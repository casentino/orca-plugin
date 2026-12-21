import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type {
  ChatTarget,
  ContextPacketRequest,
  HostBridge,
  PromptTemplateId
} from './../protocol';
import { Copy, MessageSquarePlus, Play, Send, Sparkles } from 'lucide-react';
import { useInView } from '../utils/useInView.js';
import { showAnswer } from '../utils/answerWindow.js';

export interface ChatTransferMenuProps {
  bridge: HostBridge;
  workspaceId: string;
  packetRequest: Omit<ContextPacketRequest, 'promptTemplate'>;
  defaultTemplate?: PromptTemplateId;
  compact?: boolean;
  label?: string;
  placement?: 'down' | 'up';
  onToast: (msg: string) => void;
}

const TEMPLATE_OPTIONS: Array<{ id: PromptTemplateId; label: string }> = [
  { id: 'none', label: '요청 없이' },
  { id: 'explain', label: '설명해 줘' },
  { id: 'refactor', label: '리팩터링' },
  { id: 'break-cycle', label: '순환 끊기' },
  { id: 'tests', label: '테스트 작성' },
  { id: 'trace', label: '흐름 추적' }
];

const AGENT_OPTIONS: Array<{ id: string; label: string }> = [
  { id: 'claude', label: 'Claude' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'antigravity', label: 'Antigravity' },
  { id: 'codex', label: 'Codex' }
];

async function copyTextWithFallback(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to textarea fallback
    }
  }
  if (typeof document === 'undefined') return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.insetInlineStart = '-9999px';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  } finally {
    document.body.removeChild(textarea);
  }
  return ok;
}

export function ChatTransferMenu({
  bridge,
  workspaceId,
  packetRequest,
  defaultTemplate = 'none',
  compact = false,
  label,
  placement = 'down',
  onToast
}: ChatTransferMenuProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const tplId = useId();
  const targetId = useId();
  const [open, setOpen] = useState(false);
  const menuRef = useInView<HTMLDivElement>(open);
  const [template, setTemplate] = useState<PromptTemplateId>(defaultTemplate);
  const [targets, setTargets] = useState<ChatTarget[]>([]);
  const [selectedTargetId, setSelectedTargetId] = useState<string>('');
  const [selectedAgent, setSelectedAgent] = useState<string>('claude');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setTemplate(defaultTemplate);
  }, [defaultTemplate]);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    if (bridge.capabilities.chatSend) {
      void bridge
        .request('chat.targets', { workspaceId: workspaceId || undefined })
        .then((list) => {
          if (cancelled) return;
          setTargets(list);
          setSelectedTargetId((prev) =>
            prev && list.some((t) => t.id === prev) ? prev : (list[0]?.id ?? '')
          );
        })
        .catch(() => {
          if (!cancelled) setTargets([]);
        });
    }

    const onKeyDown = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        setOpen(false);
      }
    };

    const onPointerDown = (ev: MouseEvent): void => {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      cancelled = true;
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open, bridge, workspaceId]);

  const buildPacket = useCallback(async () => {
    return bridge.request('context.build', {
      ...packetRequest,
      workspaceId: packetRequest.workspaceId ?? (workspaceId || undefined),
      promptTemplate: template
    });
  }, [bridge, packetRequest, workspaceId, template]);

  const handleCopy = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const packet = await buildPacket();
      const copied = await copyTextWithFallback(packet.markdown);
      if (copied) {
        onToast(`Copied ~${packet.tokenEstimate} tokens`);
        setOpen(false);
      } else {
        onToast('Clipboard unavailable — unable to copy context');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to build context packet');
    } finally {
      setBusy(false);
    }
  };

  const handleSend = async (enter: boolean): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const packet = await buildPacket();
      const res = await bridge.request('chat.send', {
        workspaceId: workspaceId || undefined,
        targetId: selectedTargetId || undefined,
        text: packet.markdown,
        enter
      });
      if (res.ok) {
        const dest = res.targetLabel ?? res.delivery;
        onToast(enter ? `Sent to ${dest}` : `Drafted in ${dest}`);
        setOpen(false);
        if (enter && res.terminalId) {
          showAnswer({
            terminalId: res.terminalId,
            agent: res.agent ?? 'agent',
            label: res.targetLabel?.split(' — ')[0] ?? res.agent ?? '에이전트',
            workspaceId: workspaceId || undefined
          });
        }
      } else {
        onToast(res.error ?? 'Failed to send context to chat');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to send context to chat');
    } finally {
      setBusy(false);
    }
  };

  const handleLaunchAgent = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const packet = await buildPacket();
      const res = await bridge.request('agent.launch', {
        workspaceId: workspaceId || undefined,
        agent: selectedAgent,
        prompt: packet.markdown
      });
      if (res.ok) {
        onToast(`Launched ${selectedAgent} agent`);
        setOpen(false);
        if (res.terminalId) {
          const name = AGENT_OPTIONS.find((ag) => ag.id === selectedAgent)?.label ?? selectedAgent;
          showAnswer({ terminalId: res.terminalId, agent: selectedAgent, label: `${name} (새 에이전트)`, workspaceId: workspaceId || undefined });
        }
      } else {
        onToast(res.error ?? `Failed to launch ${selectedAgent}`);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : `Failed to launch ${selectedAgent}`);
    } finally {
      setBusy(false);
    }
  };

  const triggerText = label ?? (compact ? 'Ask' : 'Ask / Send');

  return (
    <div
      ref={wrapRef}
      className="gs-chat-menu-wrap nodrag nopan"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className={compact ? 'gs-mini-btn gs-chat-trigger' : 'gs-btn gs-btn--primary gs-chat-trigger'}
        aria-expanded={open}
        data-tip="이 코드와 주변 관계를 정리해 복사하거나 AI 에이전트에게 보냅니다." aria-haspopup="dialog"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        <MessageSquarePlus size={compact ? 11 : 13} aria-hidden="true" />
        <span>{triggerText}</span>
      </button>

      {open && (
        <div
          ref={menuRef}
          className={`gs-chat-popover${placement === 'up' ? ' gs-chat-popover--up' : ''}`}
          role="dialog"
          aria-label="Send graph context to chat"
        >
          <div className="gs-chat-field">
            <label className="gs-chat-label" htmlFor={tplId}>
              요청
            </label>
            <select
              data-tip="코드 정보 앞에 붙일 요청을 고릅니다. 설명, 리팩터링, 테스트 작성 등이 있습니다." id={tplId}
              className="gs-select gs-chat-select"
              value={template}
              onChange={(e) => setTemplate(e.target.value as PromptTemplateId)}
              disabled={busy}
            >
              {TEMPLATE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {targets.length > 0 && (
            <div className="gs-chat-field">
              <label className="gs-chat-label" htmlFor={targetId}>
                받을 에이전트
              </label>
              <select
                data-tip="내용을 받을 에이전트를 고릅니다." id={targetId}
                className="gs-select gs-chat-select"
                value={selectedTargetId}
                onChange={(e) => setSelectedTargetId(e.target.value)}
                disabled={busy}
              >
                {targets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="gs-chat-actions">
            <button
              type="button"
              className="gs-btn gs-chat-action-btn"
              disabled={busy}
              data-tip="정리한 내용을 클립보드에 복사합니다." onClick={() => void handleCopy()}
            >
              <Copy size={12} aria-hidden="true" />
              <span>내용 복사</span>
            </button>

            {bridge.capabilities.chatSend && (
              <>
                <button
                  type="button"
                  className="gs-btn gs-chat-action-btn"
                  disabled={busy}
                  data-tip="에이전트 입력창에 적어만 둡니다. 보내기는 직접 합니다." onClick={() => void handleSend(false)}
                >
                  <Sparkles size={12} aria-hidden="true" />
                  <span>입력창에 적기</span>
                </button>
                <button
                  type="button"
                  className="gs-btn gs-btn--primary gs-chat-action-btn"
                  disabled={busy}
                  data-tip="에이전트에게 바로 보냅니다." onClick={() => void handleSend(true)}
                >
                  <Send size={12} aria-hidden="true" />
                  <span>바로 보내기</span>
                </button>
              </>
            )}
          </div>

          {bridge.capabilities.agentLaunch && (
            <div className="gs-chat-agent-row">
              <select
                data-tip="새로 띄울 에이전트를 고릅니다." aria-label="Agent type"
                className="gs-select gs-chat-agent-select"
                value={selectedAgent}
                onChange={(e) => setSelectedAgent(e.target.value)}
                disabled={busy}
              >
                {AGENT_OPTIONS.map((ag) => (
                  <option key={ag.id} value={ag.id}>
                    {ag.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="gs-btn"
                disabled={busy}
                data-tip="새 에이전트를 띄우고 정리한 내용을 첫 질문으로 보냅니다." onClick={() => void handleLaunchAgent()}
              >
                <Play size={12} aria-hidden="true" />
                <span>새 에이전트에게 묻기</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
