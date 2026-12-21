import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AgentState, HostBridge } from '../protocol';
import { ChevronDown, ChevronUp, MessageSquareText, Send, SquareTerminal, X } from 'lucide-react';
import { answerBlocks, answerLines, closeAnswer, onAnswer, type AskedAgent } from '../utils/answerWindow.js';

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

/** Where the window sits and how big it is, in studio pixels. */
type Place = { x: number; y: number; w: number; h: number };
type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

const EDGES: Edge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
const MIN_W = 280;
const MIN_H = 180;

function firstPlace(): Place {
  const w = Math.min(520, window.innerWidth - 32);
  const h = Math.min(440, window.innerHeight - 120);
  return { x: window.innerWidth - w - 16, y: window.innerHeight - h - 64, w, h };
}

function savedPlace(): Place {
  const first = firstPlace();
  try {
    const place = JSON.parse(localStorage.getItem(PLACE_KEY) ?? 'null') as Partial<Place> | null;
    if (!place || !Number.isFinite(place.x) || !Number.isFinite(place.y)) return first;
    // A place saved before the window could be resized has no size.
    return clamp({
      x: place.x!,
      y: place.y!,
      w: Number.isFinite(place.w) ? place.w! : first.w,
      h: Number.isFinite(place.h) ? place.h! : first.h
    });
  } catch {
    return first;
  }
}

function keepPlace(place: Place): void {
  try {
    localStorage.setItem(PLACE_KEY, JSON.stringify(place));
  } catch {
    // The place is only a convenience.
  }
}

/** Fits the window in the studio and keeps its header inside, so it can always be dragged back. */
function clamp(place: Place): Place {
  const w = Math.max(MIN_W, Math.min(place.w, window.innerWidth - 16));
  const h = Math.max(MIN_H, Math.min(place.h, window.innerHeight - 16));
  return {
    w,
    h,
    x: Math.min(Math.max(place.x, 80 - w), window.innerWidth - 80),
    y: Math.min(Math.max(place.y, 8), Math.max(8, window.innerHeight - 40))
  };
}

/** The place after dragging `edge` by (dx, dy) from `start`; the opposite edge stays put. */
function resized(start: Place, edge: Edge, dx: number, dy: number): Place {
  const maxW = window.innerWidth - 16, maxH = window.innerHeight - 16;
  let { x, y, w, h } = start;
  if (edge.includes('e')) w = start.w + dx;
  if (edge.includes('s')) h = start.h + dy;
  if (edge.includes('w')) w = start.w - dx;
  if (edge.includes('n')) h = start.h - dy;
  w = Math.max(MIN_W, Math.min(w, maxW));
  h = Math.max(MIN_H, Math.min(h, maxH));
  if (edge.includes('w')) x = start.x + start.w - w;
  if (edge.includes('n')) {
    // The top edge stops at the top of the studio, so the header stays in reach.
    y = Math.max(8, start.y + start.h - h);
    h = start.y + start.h - y;
  }
  return { x, y, w, h };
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
  const [place, setPlace] = useState<Place>(savedPlace);
  const boxRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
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

  /** Follows the pointer until it is let go, then remembers where the window ended up. */
  const follow = (ev: React.PointerEvent, next: (dx: number, dy: number) => Place): void => {
    ev.preventDefault();
    const sx = ev.clientX, sy = ev.clientY;
    let last = place;
    const move = (e: PointerEvent): void => {
      last = next(e.clientX - sx, e.clientY - sy);
      setPlace(last);
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      keepPlace(last);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const startDrag = (ev: React.PointerEvent<HTMLDivElement>): void => {
    if ((ev.target as HTMLElement).closest('button')) return;
    const start = place;
    follow(ev, (dx, dy) => clamp({ ...start, x: start.x + dx, y: start.y + dy }));
  };

  const startResize = (ev: React.PointerEvent<HTMLDivElement>, edge: Edge): void => {
    ev.stopPropagation();
    const start = place;
    follow(ev, (dx, dy) => resized(start, edge, dx, dy));
  };

  // A smaller studio, or a place saved in a bigger one, could leave the window out of sight.
  useEffect(() => {
    const keep = (): void => setPlace((p) => clamp(p));
    keep();
    window.addEventListener('resize', keep);
    return () => window.removeEventListener('resize', keep);
  }, [asked]);

  const blocks = useMemo(() => answerBlocks(lines), [lines]);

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
      style={{ left: place.x, top: place.y, inlineSize: place.w, blockSize: folded ? undefined : place.h }}
      role="dialog"
      aria-label={`${asked.label}의 답`}
    >
      {!folded &&
        EDGES.map((edge) => (
          <div key={edge} className={`gs-answer-edge gs-answer-edge--${edge}`} onPointerDown={(e) => startResize(e, edge)} aria-hidden="true" />
        ))}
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
            <div
              ref={bodyRef}
              className="gs-answer-body"
              onScroll={(e) => {
                const el = e.currentTarget;
                stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
              }}
            >
              {blocks.length ? (
                blocks.map((block, i) =>
                  block.kind === 'gap' ? (
                    <div key={i} className="gs-answer-gap" />
                  ) : block.kind === 'pre' ? (
                    <pre key={i} className="gs-answer-pre">
                      {block.text}
                    </pre>
                  ) : (
                    <div key={i} className="gs-answer-line" style={{ paddingInlineStart: `${Math.min(block.indent, 24) * 0.5}em` }}>
                      {block.marker && <span className={`gs-answer-mark${/^[⏺●]$/.test(block.marker) ? ' gs-answer-mark--turn' : block.marker === '⎿' ? ' gs-answer-mark--tool' : ''}`}>{/^[⏺●]$/.test(block.marker) ? '●' : block.marker}</span>}
                      <span className="gs-answer-text">{block.text}</span>
                    </div>
                  )
                )
              ) : (
                <p className="gs-answer-empty">에이전트가 답을 쓰기 시작하면 여기에 보입니다…</p>
              )}
            </div>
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
