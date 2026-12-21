import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AgentState, HostBridge } from '../protocol';
import { ChevronDown, ChevronUp, MessageSquareText, Send, SquareTerminal, X } from 'lucide-react';
import { answerLines, closeAnswer, onAnswer, type AskedAgent } from '../utils/answerWindow.js';

export interface AnswerWindowProps {
  bridge: HostBridge;
  onToast: (msg: string) => void;
}

const READ_MS = 2000;
const PLACE_KEY = 'gs-answer-window-place';

const STATE_TEXT: Record<AgentState, string> = {
  working: '답하는 중',
  done: '답변 끝',
  waiting: '확인 필요',
  blocked: '확인 필요'
};

type Place = { x: number; y: number };

function savedPlace(): Place | null {
  try {
    const place = JSON.parse(localStorage.getItem(PLACE_KEY) ?? 'null') as Place | null;
    return place && Number.isFinite(place.x) && Number.isFinite(place.y) ? place : null;
  } catch {
    return null;
  }
}

/** Keeps the window's header inside the studio, so it can always be dragged back. */
function clamp(place: Place, box: HTMLElement): Place {
  const width = box.offsetWidth, height = box.offsetHeight;
  return {
    x: Math.min(Math.max(place.x, 8 - width + 80), window.innerWidth - 80),
    y: Math.min(Math.max(place.y, 8), Math.max(8, window.innerHeight - Math.min(height, 40)))
  };
}

/** A small window over the drawing that follows the answer of the agent a question went to, and sends the next one. */
export function AnswerWindow({ bridge, onToast }: AnswerWindowProps) {
  const [asked, setAsked] = useState<AskedAgent | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [state, setState] = useState<AgentState | null>(null);
  const [problem, setProblem] = useState<{ reason: string; error: string } | null>(null);
  const [folded, setFolded] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  // Bumped by 다시 읽기, so reading starts again after the person approves the permission.
  const [retry, setRetry] = useState(0);
  const [place, setPlace] = useState<Place | null>(savedPlace);
  const boxRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLPreElement>(null);
  const stickRef = useRef(true);

  useEffect(
    () =>
      onAnswer((next) => {
        setAsked(next);
        setLines([]);
        setState(next ? 'working' : null);
        setProblem(null);
        setFolded(false);
        stickRef.current = true;
      }),
    []
  );

  const read = useCallback(async () => {
    if (!asked) return;
    const res = await bridge.request('chat.read', {
      workspaceId: asked.workspaceId,
      terminalId: asked.terminalId,
      maxLines: 200
    });
    if (res.state) setState(res.state);
    if (res.ok) {
      setProblem(null);
      setLines(answerLines(res.lines ?? []));
    } else {
      setProblem({ reason: res.reason ?? 'failed', error: res.error ?? '답을 읽지 못했습니다.' });
    }
    return res;
  }, [bridge, asked]);

  useEffect(() => {
    if (!asked || folded) return;
    let stopped = false;
    let timer = 0;
    const tick = async (): Promise<void> => {
      if (stopped) return;
      let again = true;
      if (document.visibilityState === 'visible') {
        const res = await read().catch(() => null);
        // Without permission or an agent there is nothing new to read until the person acts.
        if (res && !res.ok && (res.reason === 'permission' || res.reason === 'closed')) again = false;
      }
      if (again && !stopped) timer = window.setTimeout(() => void tick(), READ_MS);
    };
    void tick();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [asked, folded, read, retry]);

  // New output keeps the newest line in sight, unless the person scrolled up to read.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (body && stickRef.current) body.scrollTop = body.scrollHeight;
  }, [lines]);

  const startDrag = (ev: React.PointerEvent<HTMLDivElement>): void => {
    if ((ev.target as HTMLElement).closest('button')) return;
    const box = boxRef.current;
    if (!box) return;
    ev.preventDefault();
    const rect = box.getBoundingClientRect();
    const dx = ev.clientX - rect.left, dy = ev.clientY - rect.top;
    let last: Place = { x: rect.left, y: rect.top };
    const move = (e: PointerEvent): void => {
      last = clamp({ x: e.clientX - dx, y: e.clientY - dy }, box);
      setPlace(last);
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      try {
        localStorage.setItem(PLACE_KEY, JSON.stringify(last));
      } catch {
        // The place is only a convenience.
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // A smaller window, or a saved place from a bigger one, could leave it out of sight.
  useEffect(() => {
    const keep = (): void => {
      if (boxRef.current) setPlace((p) => (p ? clamp(p, boxRef.current!) : p));
    };
    keep();
    window.addEventListener('resize', keep);
    return () => window.removeEventListener('resize', keep);
  }, [asked]);

  const focusTerminal = async (): Promise<void> => {
    if (!asked) return;
    try {
      const res = await bridge.request('chat.focus', { workspaceId: asked.workspaceId, terminalId: asked.terminalId });
      if (!res.ok) onToast(res.error ?? 'Orca 터미널로 옮기지 못했습니다.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Orca 터미널로 옮기지 못했습니다.');
    }
  };

  const send = async (): Promise<void> => {
    const text = draft.trim();
    if (!asked || !text || sending) return;
    setSending(true);
    try {
      const res = await bridge.request('chat.send', {
        workspaceId: asked.workspaceId,
        targetId: asked.terminalId,
        text,
        enter: true
      });
      if (res.ok) {
        setDraft('');
        setState('working');
        stickRef.current = true;
        if (folded) setFolded(false);
        else void read().catch(() => {});
      } else onToast(res.error ?? '보내지 못했습니다.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '보내지 못했습니다.');
    } finally {
      setSending(false);
    }
  };

  if (!asked) return null;
  const needsPerson = state === 'blocked' || state === 'waiting';

  return (
    <div
      ref={boxRef}
      className={`gs-answer${folded ? ' gs-answer--folded' : ''}`}
      style={place ? { left: place.x, top: place.y, right: 'auto', bottom: 'auto' } : undefined}
      role="dialog"
      aria-label={`${asked.label}의 답`}
    >
      <div className="gs-answer-head" onPointerDown={startDrag} data-tip="끌어서 옮깁니다.">
        <MessageSquareText size={13} aria-hidden="true" />
        <span className="gs-answer-title">{asked.label}</span>
        {state && <span className={`gs-answer-state gs-answer-state--${state}`}>{STATE_TEXT[state]}</span>}
        <button type="button" className="gs-answer-btn" onClick={() => void focusTerminal()} data-tip="Orca에서 이 에이전트의 터미널을 엽니다." aria-label="Orca 터미널에서 보기">
          <SquareTerminal size={13} aria-hidden="true" />
        </button>
        <button type="button" className="gs-answer-btn" onClick={() => setFolded((f) => !f)} data-tip={folded ? '펼칩니다.' : '접습니다. 접은 동안은 답을 읽지 않습니다.'} aria-label={folded ? '펼치기' : '접기'}>
          {folded ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
        </button>
        <button type="button" className="gs-answer-btn" onClick={closeAnswer} data-tip="답 창을 닫습니다. 에이전트는 계속 돕니다." aria-label="답 창 닫기">
          <X size={13} aria-hidden="true" />
        </button>
      </div>

      {!folded && (
        <>
          {problem ? (
            <div className="gs-answer-problem">
              <p>
                {problem.reason === 'permission'
                  ? '답을 여기서 보려면 Orca의 플러그인 설정에서 Local Graph Studio의 「터미널 읽기」 권한을 승인해 주세요. 그 전에는 Orca 터미널에서 답을 볼 수 있습니다.'
                  : problem.error}
              </p>
              <div className="gs-answer-problem-actions">
                {problem.reason !== 'closed' && (
                  <button type="button" className="gs-btn" onClick={() => setRetry((n) => n + 1)} data-tip="권한을 승인한 뒤 답을 다시 읽습니다.">
                    다시 읽기
                  </button>
                )}
                {problem.reason !== 'closed' && (
                  <button type="button" className="gs-btn gs-btn--primary" onClick={() => void focusTerminal()} data-tip="Orca에서 이 에이전트의 터미널을 엽니다.">
                    <SquareTerminal size={12} aria-hidden="true" />
                    <span>터미널에서 보기</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <pre
              ref={bodyRef}
              className="gs-answer-body"
              onScroll={(e) => {
                const el = e.currentTarget;
                stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
              }}
            >
              {lines.length ? lines.join('\n') : '에이전트가 답을 쓰기 시작하면 여기에 보입니다…'}
            </pre>
          )}

          <form
            className="gs-answer-ask"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <textarea
              className="gs-answer-input"
              value={draft}
              placeholder={needsPerson ? '에이전트가 확인을 기다립니다. 터미널에서 먼저 답해 주세요.' : '이어서 묻기 (Enter 보내기, Shift+Enter 줄바꿈)'}
              rows={2}
              disabled={sending || problem?.reason === 'closed'}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            <button type="submit" className="gs-btn gs-btn--primary gs-answer-send" disabled={sending || !draft.trim() || needsPerson} aria-label="보내기" data-tip="이 에이전트에게 이어서 묻습니다.">
              <Send size={12} aria-hidden="true" />
            </button>
          </form>
        </>
      )}
    </div>
  );
}
