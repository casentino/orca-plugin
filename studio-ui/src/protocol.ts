import type { NoteMap, OrphanNote } from './utils/notes.js';
export interface RawGraphNode {
  id: string;
  label: string;
  norm_label?: string;
  community?: string | number;
  file_type?: string;
  source_file?: string;
  source_location?: string;
  _callable?: boolean;
  _callable_class?: boolean;
  external?: boolean;
  type?: string;
  metadata?: Record<string, unknown>;
}

export interface RawGraphLink {
  source: string;
  target: string;
  relation: string;
  confidence?: string;
  confidence_score?: number;
  weight?: number;
  source_file?: string;
  source_location?: string;
  context?: string;
}

export interface RawGraphJson {
  directed?: boolean;
  multigraph?: boolean;
  graph?: {
    schema_version?: string;
    graphify_version?: string;
    [key: string]: unknown;
  };
  nodes: RawGraphNode[];
  links: RawGraphLink[];
  hyperedges?: unknown[];
  built_at_commit?: string;
}

export interface RawAnalysisJson {
  communities?: Record<string, string[]>;
  cohesion?: Record<string, number>;
  gods?: Array<{
    id: string;
    label: string;
    degree: number;
  }>;
  surprises?: Array<{
    source: string;
    target: string;
    source_files?: string[];
    confidence?: string;
    relation?: string;
    why?: string;
  }>;
  tokens?: Record<string, unknown>;
}

export interface WorkspaceInfo {
  id: string;
  name: string;
  path: string;
  branch?: string | null;
  hasGraph: boolean;
  /** The repository a worktree belongs to; its worktrees are listed under it. */
  projectId?: string | null;
  project?: string | null;
  /** False for a linked worktree, which is shown under its repository. */
  isMain?: boolean;
}

export interface FreshnessInfo {
  builtAtCommit: string | null;
  headCommit: string | null;
  isStale: boolean;
  graphifyVersion: string | null;
  schemaVersion: string | null;
}

export interface CommunitySummary {
  id: string;
  label: string;
  nodeCount: number;
  fileCount: number;
  cohesion: number;
  topNodes: Array<{ id: string; label: string; degree: number }>;
  color: string;
}

export interface CycleInfo {
  files: string[];
  length: number;
}

export interface FacetCount {
  id: string;
  label: string;
  count: number;
}

export interface GodNodeInfo {
  id: string;
  label: string;
  degree: number;
  community: string;
  fileType?: string;
  sourceFile?: string;
  sourceLocation?: string;
}

export interface SurpriseInfo {
  source: string;
  target: string;
  sourceId?: string;
  targetId?: string;
  sourceFiles: string[];
  relation: string;
  confidence: string;
  why: string;
}

export interface GraphStats {
  nodes: number;
  links: number;
  communities: number;
  files: number;
  extractedLinks: number;
  inferredLinks: number;
  relations: Record<string, number>;
  fileTypes: Record<string, number>;
}

export interface GraphSummary {
  workspaceId: string;
  workspaceName: string;
  graphPath: string | null;
  loaded: boolean;
  error?: string;
  freshness: FreshnessInfo;
  stats: GraphStats;
  communities: CommunitySummary[];
  gods: GodNodeInfo[];
  cycles: CycleInfo[];
  surprises: SurpriseInfo[];
  defaultFocusNodeId?: string;
  availableLanguages?: FacetCount[];
  availableFolders?: FacetCount[];
  activeFilter?: { language?: string; folder?: string };
}

export type SubgraphMode = 'community' | 'ego' | 'blast' | 'path';

export interface SubgraphRequest {
  workspaceId?: string;
  mode: SubgraphMode;
  nodeId?: string;
  targetNodeId?: string;
  communityId?: string;
  depth?: number;
  relations?: string[];
  includeInferred?: boolean;
  maxNodes?: number;
  language?: string;
  folder?: string;
}

export type SubgraphNodeRole =
  | 'focus'
  | 'caller'
  | 'callee'
  | 'test'
  | 'affected'
  | 'member'
  | 'bridge';

export interface SubgraphNode {
  id: string;
  label: string;
  community: string;
  fileType: string;
  sourceFile?: string;
  sourceLocation?: string;
  degree: number;
  inDegree: number;
  outDegree: number;
  role: SubgraphNodeRole;
  hop: number;
  isExternal?: boolean;
}

export interface SubgraphEdge {
  id: string;
  source: string;
  target: string;
  relation: string;
  confidence: 'EXTRACTED' | 'INFERRED';
  sourceFile?: string;
  sourceLocation?: string;
  context?: string;
  weight: number;
}

export interface SubgraphResult {
  mode: SubgraphMode;
  focusId?: string;
  nodes: SubgraphNode[];
  edges: SubgraphEdge[];
  truncated: boolean;
  totalMatched: number;
}

export interface LinkedNodeRef {
  id: string;
  label: string;
  sourceFile?: string;
  sourceLocation?: string;
  confidence: string;
  context?: string;
}

export interface NodeDetail {
  id: string;
  label: string;
  community: string;
  communityLabel: string;
  fileType: string;
  sourceFile?: string;
  sourceLocation?: string;
  line?: number;
  degree: number;
  isExternal: boolean;
  isCallable: boolean;
  incoming: Record<string, LinkedNodeRef[]>;
  outgoing: Record<string, LinkedNodeRef[]>;
  /** Missing for code that is itself a test. */
  tests?: { total: number; items: LinkedNodeRef[] };
}

export interface SearchRequest {
  workspaceId?: string;
  query: string;
  communityId?: string;
  fileType?: string;
  limit?: number;
  language?: string;
  folder?: string;
}

export interface SearchHit {
  id: string;
  label: string;
  community: string;
  fileType: string;
  sourceFile?: string;
  sourceLocation?: string;
  degree: number;
  score: number;
  /** The comment a question matched. */
  note?: string;
}

export interface SearchResult {
  hits: SearchHit[];
  total: number;
}

export interface EditorOpenRequest {
  workspaceId?: string;
  sourceFile: string;
  line?: number;
}

export interface EditorOpenResult {
  opened: boolean;
  copiedLocation?: string;
  note?: string;
}

export type GraphSyncMode = 'update' | 'extract';

export interface GraphSyncRequest {
  workspaceId?: string;
  mode?: GraphSyncMode;
}

export interface GraphSyncResult {
  ok: boolean;
  mode: GraphSyncMode;
  durationMs: number;
  command: string;
  output?: string;
  error?: string;
  summary?: GraphSummary;
}

export interface ChatTarget {
  id: string;
  label: string;
  kind: 'agent' | 'terminal' | 'vscode-chat';
  agent?: string | null;
  state?: string;
}

export type ContextPacketKind =
  | 'node'
  | 'subgraph'
  | 'community'
  | 'cycle'
  | 'surprise'
  | 'pinned';

export type PromptTemplateId =
  | 'none'
  | 'explain'
  | 'refactor'
  | 'break-cycle'
  | 'tests'
  | 'trace';

export interface ContextPacketRequest {
  workspaceId?: string;
  kind: ContextPacketKind;
  nodeId?: string;
  nodeIds?: string[];
  targetNodeId?: string;
  communityId?: string;
  subgraphMode?: SubgraphMode;
  depth?: number;
  cycleFiles?: string[];
  surprise?: SurpriseInfo;
  promptTemplate?: PromptTemplateId;
  language?: string;
  folder?: string;
}

export interface ContextPacketResult {
  title: string;
  markdown: string;
  tokenEstimate: number;
  nodeCount: number;
  fileCount: number;
}

export interface ChatSendRequest {
  workspaceId?: string;
  targetId?: string;
  text: string;
  enter?: boolean;
}

export interface ChatSendResult {
  ok: boolean;
  delivery: 'terminal' | 'vscode-chat' | 'clipboard-fallback';
  targetLabel?: string;
  /** The agent's terminal, so the answer window can follow its reply. */
  terminalId?: string;
  agent?: string;
  error?: string;
}

export type AgentState = 'working' | 'blocked' | 'waiting' | 'done';

export interface ChatReadRequest {
  workspaceId?: string;
  terminalId: string;
  maxLines?: number;
}

export interface ChatReadResult {
  ok: boolean;
  lines?: string[];
  state?: AgentState;
  agent?: string;
  /** permission: terminal:read is not approved yet; closed: the agent is gone. */
  reason?: 'permission' | 'closed' | 'failed';
  error?: string;
}

export interface AgentLaunchRequest {
  workspaceId?: string;
  agent: string;
  prompt: string;
}

export interface AgentLaunchResult {
  ok: boolean;
  terminalId?: string;
  error?: string;
}

export interface GraphNavigatePayload {
  workspaceId?: string;
  lens?: 'features' | 'flow' | 'dag' | 'radar';
  dagMode?: SubgraphMode;
  nodeId?: string;
  targetNodeId?: string;
  communityId?: string;
  language?: string | null;
  folder?: string | null;
  highlightIds?: string[];
  /** Opens the features lens on this domain, screen or page. */
  featureId?: string;
  /** Opens a saved view of this project. */
  savedId?: string;
  note?: string;
}

/** Something an agent asks to do that changes a project; it waits for the person's answer. */
export interface AgentApproval {
  token: string;
  what: string;
  project: string;
  detail: string;
}

/** `id` is set when the symbol was picked from the graph rather than typed. */
export interface ToolValue {
  text: string;
  id?: string;
}

export interface ToolResult {
  ok?: boolean;
  /** Still running: ask again with the same input. */
  pending?: boolean;
  output?: string;
  truncated?: boolean;
  file?: string;
}

export interface FeatureArea {
  id: string;
  name: string;
  kind: string;
  project: string;
  folder: string;
}
/** A method, function, class or address in a file card. */
export interface CardRow {
  id: string;
  label: string;
  owner: string | null;
  line: number | null;
  addresses: string[];
  picked?: boolean;
}
/** One line of a change: unchanged, added, removed, or a gap between parts; with its line in main and in the file now. */
export type DiffLine = [kind: ' ' | '+' | '-' | '…', old: number | null, now: number | null, text: string];
/** How one node differs from main. `whole`: its file is new, so all of it is added. */
export interface NodeChange {
  status: 'added' | 'modified';
  added: number;
  removed: number;
  lines: DiffLine[];
  more: boolean;
  whole?: boolean;
}
/** Code main has in a drawn file that the file no longer has. `line` is where it was in main. */
export interface RemovedCode {
  name: string;
  line: number;
  lines: string[];
  more: boolean;
}
export interface FileChange {
  status: 'added' | 'modified' | 'renamed';
  old?: string;
  removed: RemovedCode[];
}
/** What was compared in one project: main's name and where the branch left it, or why it could not be. */
export interface ProjectChanges {
  project: string;
  ref?: string;
  base?: string;
  /** The branch checked out, null when no branch is (a detached HEAD). */
  branch?: string | null;
  /** Commits on the branch main does not have, and on main the branch does not have. */
  ahead?: number | null;
  behind?: number | null;
  fetched?: boolean;
  fetchError?: string;
  error?: string;
  total?: number;
  /** Changed files with no card in the drawing. */
  outside?: { path: string; status: string }[];
  outsideCount?: number;
}
export interface MainChanges {
  projects: ProjectChanges[];
  /** By node id; code that did not change is left out. */
  nodes: Record<string, NodeChange>;
  /** By card file; files that did not change are left out. */
  files: Record<string, FileChange>;
}

export interface TableColumn {
  name: string;
  type: string;
  pk: boolean;
  /** The `table.column` a foreign key points to. */
  ref: string | null;
}
export interface FileCard {
  /** The file's own node, or its first row when the graph has none. */
  id: string;
  file: string;
  layer: string | null;
  /** Which domain it belongs to, when several are drawn together. */
  group: string | null;
  focus: boolean;
  /** Files one step further on that are not drawn. */
  further: { up?: number; down?: number } | null;
  /** One table, as in an ERD: its row is the table, named `DB/<database>/<table>`. */
  tables?: boolean;
  /** The table's columns, when the database was read: at most 80 of `columnCount`. */
  columns?: TableColumn[];
  columnCount?: number;
  database?: string;
  /** Where the columns were read: the database itself, or the model in the code. */
  columnsFrom?: 'db' | 'code';
  rows: CardRow[];
  more: CardRow[];
}
export interface CardsResult {
  cards: FileCard[];
  links: Array<{ from: string; fromFile: string; to: string; toFile: string; relation: string; inferred: boolean; at: unknown; times: number }>;
  /** Calls between code in the same file. */
  inner: Array<{ from: string; to: string }>;
  hidden: number;
  depth?: number;
  cut?: boolean;
}
export interface FeatureUnit {
  id: string;
  name: string;
  kind: 'domain' | 'screen' | 'page' | 'app' | 'shared';
  group: string;
  area: string;
  files: number;
  entries: number;
}
export interface FeatureList {
  areas: FeatureArea[];
  units: FeatureUnit[];
  /** Projects without a graph yet. */
  missing: string[];
  /** Each project's repository name, by the name its areas and merged ids use (a worktree's folder name). */
  repos?: Record<string, string>;
}
export interface FeatureEntry {
  id: string | null;
  label: string;
  type: string;
  file: string | null;
  line: number | null;
  part: string | null;
  also: string[];
  /** The React Native screen a native one shows. */
  opens: string | null;
}
export interface FeatureFile {
  path: string;
  symbols: number;
  users?: number;
}
export interface FeatureLinks {
  units: (FeatureUnit & { areaName: string; count: number })[];
  shared: (FeatureUnit & { areaName: string; count: number })[];
}
export interface CallSymbol {
  id: string;
  label: string;
  /** The class a method belongs to. */
  owner: string | null;
  file: string | null;
  line: number | null;
}
export interface CallTarget extends CallSymbol {
  count: number;
  callers: (CallSymbol & { at: { file: string; line: number | null }; relation: string; inferred: boolean })[];
}
/** A unit of another project, tied to the picked ones by the address of an API. */
export interface LinkedUnit extends FeatureUnit {
  areaName: string;
  count: number;
}
export interface CallPair extends FeatureUnit {
  areaName: string;
  count: number;
  /** How many of them the graph guessed by name. */
  guessed: number;
  targetCount: number;
  targets: CallTarget[];
}
export interface FeatureCalls {
  uses: { units: CallPair[]; shared: CallPair[] };
  usedBy: { units: CallPair[]; shared: CallPair[] };
}
export interface FeatureDetail extends Omit<FeatureUnit, 'entries'> {
  areaName: string;
  areaKind: string;
  entries: FeatureEntry[];
  own: FeatureFile[];
  ownCount: number;
  common: FeatureFile[];
  commonCount: number;
  tests: FeatureFile[];
  testCount: number;
  uses: FeatureLinks;
  usedBy: FeatureLinks;
}

export interface UpdateState {
  version: string;
  auto: boolean;
  checkedAt: number | null;
  checking: boolean;
  status: 'current' | 'updated' | 'approval' | 'pinned' | 'skipped' | 'failed' | null;
  code: string | null;
  message: string | null;
}
export interface FlowStep {
  id: string;
  label: string;
  /** The class a method is in. */
  owner: string | null;
  file: string | null;
  line: number | null;
  layer: string | null;
  relation: string | null;
  /** Where the step before this one uses it. */
  at: { file: string; line: number } | null;
  inferred: boolean;
  times: number;
  /** Spelled out somewhere else in the tree. */
  again: boolean;
  /** The domain, screen or page it belongs to. */
  place?: { id: string; name: string } | null;
  children: FlowStep[];
  helpers: FlowStep[];
  more?: number;
}
export interface FlowResult {
  root: FlowStep;
  total: number;
  cut: boolean;
}

export interface GraphifyRpcMap {
  'graph.flow': {
    input: { workspaceId: string; nodeId: string; up: boolean };
    output: FlowResult | null;
  };
  'graph.cards': {
    input: { workspaceId: string; mode: SubgraphMode; nodeId?: string; nodeIds?: string[]; targetNodeId?: string; unitIds?: string[]; communityId?: string; depth?: number; includeInferred?: boolean; expanded?: string[] };
    output: CardsResult | null;
  };
  'features.list': {
    input: { workspaceId: string };
    output: FeatureList;
  };
  'features.unit': {
    input: { workspaceId: string; id: string };
    output: FeatureDetail | null;
  };
  'features.calls': {
    input: { workspaceId: string; id: string };
    output: FeatureCalls | null;
  };
  'features.linked': {
    input: { workspaceId: string; ids: string[] };
    output: LinkedUnit[];
  };
  'approvals.answer': {
    input: { token: string; allow: boolean };
    output: { ok: boolean };
  };
  'studio.update': {
    input: { check?: boolean; auto?: boolean };
    output: UpdateState;
  };
  'tools.options': {
    input: Record<string, never>;
    output: { accounts: string[] };
  };
  'tools.run': {
    input: {
      workspaceId: string;
      tool: string;
      values: Record<string, ToolValue>;
      account?: string;
      confirmed?: boolean;
    };
    output: ToolResult;
  };
  'tools.open': {
    input: { workspaceId: string; tool: string; reveal: boolean };
    output: { opened: boolean };
  };
  'workspaces.list': {
    input: Record<string, never>;
    output: WorkspaceInfo[];
  };
  'workspaces.merge': {
    input: { workspaceIds: string[] };
    output: { id: string };
  };
  /** Saved views from every project; with project (a folder or merged id), only those showing it. */
  'views.list': {
    input: { project?: string };
    output: SavedViewInfo[];
  };
  'views.get': {
    input: { id: string };
    output: { entry: SavedViewEntry; markdown: string };
  };
  /** Where a saved view opens now: its project, or its projects merged again. Fails naming closed ones. */
  'views.open': {
    input: { id: string };
    output: { workspaceId: string; entry: SavedViewEntry };
  };
  'views.save': {
    input: { workspaceId: string; id?: string; name: string; memo: string; view: SavedView };
    output: { id: string; warnings?: string[] };
  };
  'views.update': {
    /** `text` replaces the text written for the view, under its memo. */
    input: { id: string; name: string; memo: string; text?: string };
    output: { ok: boolean };
  };
  'views.remove': {
    input: { id: string };
    output: { ok: boolean };
  };
  /** Notes on code: by node id as this workspace names it, and the ones whose code is gone. */
  'notes.list': {
    input: { workspaceId: string };
    output: { notes: NoteMap; orphans: OrphanNote[] };
  };
  /** Empty text removes the note. */
  'notes.set': {
    input: { workspaceId: string; id: string; text: string };
    output: { ok: boolean };
  };
  /** What the authors wrote above code (or in its docstring), by node id; code without one is left out. */
  'graph.comments': {
    input: { workspaceId: string; ids: string[] };
    output: Record<string, string>;
  };
  /** How the drawn code differs from the project's main branch, as a pull request would show it. Origin's main is fetched first, at most once a minute unless `force`. */
  'graph.diff': {
    input: { workspaceId: string; ids: string[]; fetch?: boolean; force?: boolean };
    output: MainChanges;
  };
  /** The code of one node, from its decorators to the end of its body; a file node, the top of the file. */
  'graph.code': {
    input: { workspaceId: string; id: string };
    output: { file: string; start: number; lines: string[]; more: boolean };
  };
  'notes.remove': {
    input: { key: string };
    output: { ok: boolean };
  };
  /** Names what was picked in one view as another view names it; what it lacks is left out. */
  'workspaces.carry': {
    input: { from: string; to: string; nodeIds: string[]; unitIds: string[]; folder: string | null };
    output: { nodes: Record<string, string>; units: Record<string, string>; folder: string | null };
  };
  'graph.summary': {
    input: {
      workspaceId?: string;
      rawGraphText?: string;
      rawAnalysisText?: string | null;
      language?: string;
      folder?: string;
    };
    output: GraphSummary;
  };
  'graph.subgraph': {
    input: SubgraphRequest;
    output: SubgraphResult;
  };
  'graph.nodeDetail': {
    input: { workspaceId?: string; id: string };
    output: NodeDetail | null;
  };
  'graph.search': {
    input: SearchRequest;
    output: SearchResult;
  };
  'graph.reload': {
    input: { workspaceId?: string };
    output: GraphSummary;
  };
  'graph.sync': {
    input: GraphSyncRequest;
    output: GraphSyncResult;
  };
  'context.build': {
    input: ContextPacketRequest;
    output: ContextPacketResult;
  };
  'chat.targets': {
    input: { workspaceId?: string };
    output: ChatTarget[];
  };
  'chat.send': {
    input: ChatSendRequest;
    output: ChatSendResult;
  };
  'agent.launch': {
    input: AgentLaunchRequest;
    output: AgentLaunchResult;
  };
  'chat.read': {
    input: ChatReadRequest;
    output: ChatReadResult;
  };
  'chat.focus': {
    input: { workspaceId?: string; terminalId: string };
    output: { ok: boolean; error?: string };
  };
  'graph.navigate': {
    input: GraphNavigatePayload;
    output: { ok: boolean };
  };
  'editor.open': {
    input: EditorOpenRequest;
    output: EditorOpenResult;
  };
}

export type GraphifyRpcMethod = keyof GraphifyRpcMap;

export type GraphifyHostEvent =
  | { type: 'graph.updated'; workspaceId: string; summary?: GraphSummary }
  | { type: 'cursor.focus'; workspaceId: string; sourceFile: string; line?: number; matchedNodeId?: string }
  | { type: 'graph.navigate'; payload: GraphNavigatePayload }
  | { type: 'theme.changed'; mode: 'dark' | 'light' }
  | { type: 'approvals.changed'; approvals: AgentApproval[] };

export interface ExportPayload {
  filename: string;
  mimeType: string;
  content: string;
  encoding: 'utf8' | 'base64';
}

export interface HostCapabilities {
  lineJump: boolean;
  cursorSync: boolean;
  workspaceSwitch: boolean;
  fileSave: boolean;
  chatSend?: boolean;
  agentLaunch?: boolean;
}

export interface HostBridge {
  hostKind: 'orca' | 'vscode' | 'dev';
  surface: 'panel' | 'editor';
  capabilities: HostCapabilities;
  request<K extends GraphifyRpcMethod>(
    method: K,
    input: GraphifyRpcMap[K]['input']
  ): Promise<GraphifyRpcMap[K]['output']>;
  onEvent(handler: (event: GraphifyHostEvent) => void): () => void;
  saveExport(payload: ExportPayload): Promise<{ saved: boolean }>;
  getInitialDocument?(): Promise<string | null>;
  /** Only the sidebar panel has this: it opens the studio in a window of its own. */
  openWindow?(workspaceId: string): Promise<void>;
}

/** What the flow tab shows beyond its start: the direction and which steps are open. */
export interface FlowViewState {
  up: boolean;
  toggled: Record<string, boolean>;
  openAll: boolean;
}
/** What the call drawing shows beyond the app's own picks. */
export interface CardsViewState {
  depth: number | null;
  includeInferred: boolean;
  targetNodeId: string;
  entryIds: string[];
  expanded: string[];
  opened: string[];
  /** Cards stand in columns by layer, from screens on the left to tables on the right. */
  columns?: boolean;
  /** Boxes that show where FE, BE and DB part: a single project gets its box and the tables theirs, each box named with its role. */
  boundaries?: boolean;
  /** Drawn code that has a note, so the saved text can carry them. */
  noted?: string[];
  /** Comments and notes folded to two lines (`comment:<id>`, `note:<id>`); the others show all their text. */
  folded?: string[];
  /** Cards and repository boxes (`repo:<name>`) dragged by hand: how far each is from where the layout put it. */
  moves?: Record<string, { x: number; y: number }>;
}
/** A screen as it was saved: the app's picks, and each lens's own. */
export interface SavedView {
  lens: 'features' | 'flow' | 'dag' | 'radar';
  language: string | null;
  folder: string | null;
  featureId: string | null;
  drawnUnitIds: string[];
  selectedNodeId: string | null;
  dagMode: SubgraphMode;
  dagFocusNodeId: string | null;
  /** Several starts drawn together in ego or blast, as the two ends of one ticket. */
  dagStartIds?: string[];
  dagTargetNodeId: string | null;
  dagCommunityId: string | null;
  pinned: Array<{ id: string; label: string }>;
  flow: FlowViewState | null;
  cards: CardsViewState | null;
}
export interface SavedViewInfo {
  id: string;
  name: string;
  memo: string;
  lens: string | null;
  createdAt: number;
  updatedAt: number;
  /** A project's folder, or a merged id. */
  project: string;
  projectName: string;
  roots: string[];
}
export interface SavedViewEntry extends SavedViewInfo {
  view: SavedView;
  commit: string | null;
}
/** Hands a lens its saved state; a new token means apply it again. */
export interface LensRestore<T> {
  token: number;
  state: T;
}
