// Written for this plugin: connects the studio UI to our own worker through Orca's frame API.
import type {
  AgentApproval,
  ExportPayload,
  GraphifyHostEvent,
  GraphifyRpcMap,
  GraphifyRpcMethod,
  GraphNavigatePayload,
  HostBridge,
  WorkspaceInfo
} from './../protocol';
import { requestToApply } from '../utils/agentRequest';

interface Disposable {
  dispose(): void;
}
interface OrcaFrame {
  plugin: { request(name: string, input?: unknown, options?: { timeoutMs?: number }): Promise<unknown> };
  on(event: string, handler: (payload: unknown) => void): Disposable;
  files?: {
    saveAs(options: {
      suggestedName?: string;
      mimeType?: string;
      data: string | ArrayBuffer;
    }): Promise<{ status: 'saved' | 'cancelled' }>;
  };
  document?: {
    onDidChange(handler: (doc: { content: { kind: string; text?: string } }) => void): Disposable;
  };
}
interface PollResult {
  focused: string | null;
  modified: number | null;
  navigation: { token: string; payload: GraphNavigatePayload } | null;
  /** What an agent asked the sidebar panel to show, newest only. */
  request?: { token: string; at?: number; payload: GraphNavigatePayload } | null;
  approvals?: AgentApproval[];
}
type WithWorkspace = { workspaceId?: string };

declare global {
  interface Window {
    orca?: OrcaFrame;
  }
}

const POLL_MS = 2500;
const CHUNK_CHARS = 120_000;
const DOCUMENT_WAIT_MS = 8000;

function detectSurface(): 'panel' | 'editor' {
  return document.getElementById('root')?.dataset.surface === 'editor' ? 'editor' : 'panel';
}

function toBytes(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export function detectHostBridge(): HostBridge {
  const orca = window.orca;
  if (!orca) throw new Error('Open this page from Orca');
  const surface = detectSurface();
  const listeners = new Set<(event: GraphifyHostEvent) => void>();
  const emit = (event: GraphifyHostEvent): void => listeners.forEach((listener) => listener(event));

  // Editor: the open file is a graph of its own, sent to the worker under a private id.
  const documentId = `document:${crypto.randomUUID()}`;
  let documentText: string | null = null;
  let upload: Promise<void> | null = null;
  let firstDocument: Promise<void> | null = null;

  const sendDocument = (): Promise<void> => {
    const text = documentText ?? '';
    const total = Math.max(1, Math.ceil(text.length / CHUNK_CHARS));
    const previous = upload ?? Promise.resolve();
    upload = previous
      .catch(() => {})
      .then(async () => {
        for (let index = 0; index < total; index += 1) {
          await orca.plugin.request('studio.document', {
            id: documentId,
            index,
            total,
            text: text.slice(index * CHUNK_CHARS, (index + 1) * CHUNK_CHARS)
          });
        }
      });
    return upload;
  };

  if (surface === 'editor' && orca.document) {
    const source = orca.document;
    firstDocument = new Promise((resolve) => {
      source.onDidChange((doc) => {
        const isFirst = documentText === null;
        documentText = doc.content.text ?? '';
        const sent = sendDocument();
        if (isFirst) {
          sent.catch(() => {}).then(resolve);
        } else {
          sent.then(() => emit({ type: 'graph.updated', workspaceId: documentId })).catch(() => {});
        }
      });
    });
  }

  // A tab in the floating window is an editor frame whose file names its project.
  const ownWindow = document.getElementById('root')?.dataset.window === 'own';
  const project = new Promise<string>((resolve) => {
    if (!ownWindow || !orca.document) return;
    orca.document.onDidChange((doc) => {
      try {
        const root = JSON.parse(doc.content.text ?? '').path;
        if (root) resolve(root);
      } catch {
        // Not loaded yet: the next change brings the text.
      }
    });
  });
  // The tab's own project as the worker names it, once known: agents' requests for it are this tab's.
  let ownId: string | null = null;
  // A tab must never show another project in place of its own, so it fails instead.
  const ownFirst = async (list: WorkspaceInfo[]): Promise<WorkspaceInfo[]> => {
    const late = new Promise<null>((resolve) => window.setTimeout(() => resolve(null), DOCUMENT_WAIT_MS));
    const root = await Promise.race([project, late]);
    // Only the latest merges are listed, but a tab keeps its own; the worker still checks every project in it.
    const own =
      list.find((item) => item.path === root) ??
      (root?.startsWith('merged:')
        ? {
            id: root,
            name: root
              .slice('merged:'.length)
              .split(',')
              .map((part) => decodeURIComponent(part).split('/').pop())
              .join(' + '),
            path: root,
            hasGraph: true
          }
        : undefined);
    if (!own) throw new Error("This tab's project is not open in Orca. Close the tab and open it again.");
    ownId = own.id;
    return [own, ...list.filter((item) => item !== own)];
  };

  // Remembered from the UI's own requests, so polling follows the workspace on screen.
  let shown: string | null = null;
  let polled: { workspace: string; modified: number | null; token: string | null } | null = null;
  let focused: string | null = null;

  const call = async (method: string, input: unknown): Promise<unknown> => {
    // JSON has no undefined, and Orca refuses it.
    const clean = JSON.parse(JSON.stringify(input ?? {}));
    const options = method === 'graph.sync' || method === 'tools.run' ? { timeoutMs: 120_000 } : undefined;
    try {
      return await orca.plugin.request(method, clean, options);
    } catch (error) {
      // The worker stops when idle and forgets the editor's document.
      if (documentText === null || !String(error).includes('document_expired')) throw error;
      await sendDocument();
      return orca.plugin.request(method, clean, options);
    }
  };

  // Agents talk to the tabs of the Graph Studio window, each about its own project; the editor keeps to its file.
  const followsAgents = ownWindow;
  // Undefined until the first poll, so a request made before the panel opened is not replayed.
  let lastRequest: string | null | undefined;
  const loadedAt = Date.now();
  let lastApprovals = '';

  const poll = async (): Promise<void> => {
    if (document.hidden || surface === 'editor' || (!shown && !followsAgents)) return;
    const workspace = shown;
    const result = (await orca.plugin.request('studio.poll', {
      workspaceId: workspace ?? undefined,
      ...(followsAgents && { agents: true })
    })) as PollResult;
    if (followsAgents) {
      const approvals = result.approvals ?? [];
      const seen = approvals.map((a) => a.token).join(',');
      if (seen !== lastApprovals) {
        lastApprovals = seen;
        emit({ type: 'approvals.changed', approvals });
      }
      const fresh = requestToApply(lastRequest, result.request, loadedAt, ownId);
      lastRequest = result.request?.token ?? null;
      if (fresh && result.request) {
        emit({ type: 'graph.navigate', payload: result.request.payload });
        return;
      }
    }
    if (!workspace || workspace !== shown) return;
    // The sidebar follows the focused project; each tab keeps its own.
    const movedTo = !ownWindow && focused && result.focused !== focused ? result.focused : null;
    focused = result.focused ?? focused;
    if (movedTo && movedTo !== shown) {
      emit({ type: 'graph.updated', workspaceId: movedTo });
      return;
    }
    const token = result.navigation?.token ?? null;
    const before = polled;
    polled = { workspace, modified: result.modified, token };
    if (before?.workspace !== workspace) return;
    if (result.modified !== before.modified) emit({ type: 'graph.updated', workspaceId: workspace });
    if (result.navigation && token !== before.token) {
      emit({ type: 'graph.navigate', payload: result.navigation.payload });
    }
  };

  return {
    hostKind: 'orca',
    surface,
    capabilities: {
      lineJump: false,
      cursorSync: false,
      workspaceSwitch: true,
      fileSave: Boolean(orca.files),
      chatSend: true,
      agentLaunch: true
    },
    async request<K extends GraphifyRpcMethod>(
      method: K,
      input: GraphifyRpcMap[K]['input']
    ): Promise<GraphifyRpcMap[K]['output']> {
      if (method === 'workspaces.list') {
        const list = (await call(method, input)) as WorkspaceInfo[];
        if (ownWindow) return (await ownFirst(list)) as GraphifyRpcMap[K]['output'];
        if (!firstDocument) return list as GraphifyRpcMap[K]['output'];
        await firstDocument;
        const own: WorkspaceInfo = { id: documentId, name: 'This file', path: '', hasGraph: true };
        return [own, ...list] as GraphifyRpcMap[K]['output'];
      }
      // Without an id the worker picks the focused project, which is wrong for a tab.
      if (ownWindow && method === 'graph.summary' && !(input as WithWorkspace).workspaceId) {
        const [own] = await ownFirst((await call('workspaces.list', {})) as WorkspaceInfo[]);
        input = { ...input, workspaceId: own.id };
      }
      const output = await call(method, input);
      if (method === 'graph.summary') shown = (output as WithWorkspace).workspaceId ?? null;
      return output as GraphifyRpcMap[K]['output'];
    },
    onEvent(handler) {
      listeners.add(handler);
      const theme = orca.on('theme', (payload) => {
        const mode = (payload as { colorScheme?: string } | null)?.colorScheme;
        if (mode === 'light' || mode === 'dark') handler({ type: 'theme.changed', mode });
      });
      const timer = window.setInterval(() => void poll().catch(() => {}), POLL_MS);
      return () => {
        listeners.delete(handler);
        theme.dispose();
        window.clearInterval(timer);
      };
    },
    openWindow:
      surface === 'panel' && !ownWindow
        ? async (workspaceId) => void (await call('studio.openWindow', { workspaceId }))
        : undefined,
    async saveExport(payload: ExportPayload): Promise<{ saved: boolean }> {
      const data = payload.encoding === 'base64' ? toBytes(payload.content) : payload.content;
      if (orca.files) {
        const result = await orca.files.saveAs({
          suggestedName: payload.filename,
          mimeType: payload.mimeType,
          data
        });
        return { saved: result.status === 'saved' };
      }
      const url = URL.createObjectURL(new Blob([data], { type: payload.mimeType }));
      const link = document.createElement('a');
      link.href = url;
      link.download = payload.filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      return { saved: true };
    }
  };
}
