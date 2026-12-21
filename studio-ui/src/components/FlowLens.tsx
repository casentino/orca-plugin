// Written for this plugin: one piece of code and only what it runs, or only what leads to it, read top to bottom.
import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, ChevronDown, ChevronRight, FileCode2, LocateFixed, StickyNote } from 'lucide-react';
import type { CommentMap, NoteMap } from '../utils/notes.js';
import { CommentStrip, NoteEditor, NoteStrip } from './NoteEditor.js';
import type { FlowResult, FlowStep, FlowViewState, HostBridge, LensRestore } from './../protocol';
import { repoChange } from '../utils/repos.js';
import { reachesTable, shownSteps } from '../utils/flowSteps.js';

interface FlowLensProps {
  bridge: HostBridge;
  workspaceId: string;
  /** Changes when the graph was rebuilt. */
  revision: unknown;
  nodeId: string | null;
  selectedId: string | null;
  onStart: (nodeId: string) => void;
  onSelectNode: (nodeId: string) => void;
  onOpenEditor: (sourceFile: string, line?: number) => void;
  /** Lets the app read what is open here, to save it. */
  onRegisterView?: (read: (() => FlowViewState) | null) => void;
  restore?: LensRestore<FlowViewState> | null;
  notes: NoteMap;
  onSetNote: (id: string, text: string) => void;
}

const REASON: Record<string, string> = {
  calls_api: 'HTTP 호출',
  depends_on: '먼저 실행',
  enqueues: '나중에 실행',
  schedules: '예약 실행',
  triggers: '저장 뒤 실행',
  sends_signal: '신호',
  queries: 'DB 조회·저장',
  stored_in: '저장 테이블',
  indirect_call: '넘겨서 실행'
};
const ALL_OPEN = 45;

const nameOf = (step: FlowStep) => {
  const label = step.label.replace(/^\./, '');
  return step.owner ? `${step.owner}.${label}` : label;
};
const shortFile = (file: string) => file.split('/').slice(-2).join('/');

export function FlowLens({ bridge, workspaceId, revision, nodeId, selectedId, onStart, onSelectNode, onOpenEditor, onRegisterView, restore, notes, onSetNote }: FlowLensProps) {
  // The step whose note is being written, by its place in the tree.
  const [writing, setWriting] = useState<string | null>(null);
  const [showComments, setShowComments] = useState(true);
  const [showTables, setShowTables] = useState(true);
  const [comments, setComments] = useState<CommentMap>({});
  const [up, setUp] = useState(false);
  const [flow, setFlow] = useState<FlowResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [openAll, setOpenAll] = useState(true);
  const [found, setFound] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // A saved view's open steps, put back once its flow has loaded.
  const pendingRef = useRef<FlowViewState | null>(null);
  const [restored, setRestored] = useState(0);
  const viewRef = useRef<FlowViewState>({ up, toggled, openAll });
  viewRef.current = { up, toggled, openAll };

  useEffect(() => {
    onRegisterView?.(() => viewRef.current);
    return () => onRegisterView?.(null);
  }, [onRegisterView]);
  useEffect(() => {
    if (!restore) return;
    pendingRef.current = restore.state;
    setUp(restore.state.up);
    setRestored(restore.token);
  }, [restore]);

  useEffect(() => {
    setToggled({});
    setFound(null);
    setFlow(null);
  }, [workspaceId, nodeId, up]);
  useEffect(() => {
    if (!nodeId) return;
    let stale = false;
    setLoading(true);
    setError(null);
    bridge
      .request('graph.flow', { workspaceId, nodeId, up })
      .then((next) => {
        if (stale) return;
        setFlow(next);
        const saved = pendingRef.current;
        pendingRef.current = null;
        if (saved) {
          setToggled(saved.toggled);
          setOpenAll(saved.openAll);
        } else setOpenAll((next?.total ?? 0) <= ALL_OPEN);
        if (!next) setError('이 그래프에 없는 코드입니다. 검색해서 다시 골라 주세요.');
      })
      .catch((err) => !stale && setError(err instanceof Error ? err.message : '흐름을 읽지 못했습니다'))
      .finally(() => !stale && setLoading(false));
    return () => {
      stale = true;
    };
  }, [bridge, workspaceId, revision, nodeId, up, restored]);

  // The comments on every step, read once the flow is there.
  useEffect(() => {
    setComments({});
    if (!flow || !showComments) return;
    const ids = new Set<string>();
    const walk = (step: FlowStep) => {
      if (ids.size >= 600) return;
      ids.add(step.id);
      for (const next of [...step.children, ...step.helpers]) walk(next);
    };
    walk(flow.root);
    let stale = false;
    bridge
      .request('graph.comments', { workspaceId, ids: [...ids] })
      .then((map) => !stale && setComments(map))
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [bridge, workspaceId, flow, showComments]);

  useEffect(() => {
    if (found) listRef.current?.querySelector('[data-found="true"]')?.scrollIntoView({ block: 'center' });
  }, [found]);

  if (!nodeId) {
    return (
      <div className="gs-feature-empty gs-flow-empty">
        <p>어디서 시작할지 고르면 그 코드와 이어진 흐름만 보여줍니다.</p>
        <p>위쪽 검색창에서 API 주소, 함수, 화면 이름을 찾아 고르거나, 기능 탭에서 주소나 화면 옆의 흐름 버튼을 누르세요.</p>
      </div>
    );
  }

  const isOpen = (key: string, depth: number) => toggled[key] ?? (openAll || depth < 2);
  const toggle = (key: string, depth: number) => setToggled((prev) => ({ ...prev, [key]: !isOpen(key, depth) }));
  const setAll = (open: boolean) => {
    setToggled({});
    setOpenAll(open);
  };
  /** Opens the way to where a repeated step is spelled out. */
  const reveal = (id: string) => {
    const path: string[] = [];
    const walk = (step: FlowStep, key: string): boolean => {
      path.push(key);
      if (step.id === id && !step.again) return true;
      if (step.children.some((child, i) => walk(child, `${key}/${i}`))) return true;
      path.pop();
      return false;
    };
    if (!flow || !walk(flow.root, '0')) return;
    setToggled((prev) => ({ ...prev, ...Object.fromEntries(path.map((key) => [key, true])) }));
    setFound(path[path.length - 1]);
  };

  const row = (step: FlowStep, key: string, depth: number, parent: FlowStep | null, folds: boolean) => {
    const open = isOpen(key, depth);
    const at = up ? step.at : step.file ? { file: step.file, line: step.line } : null;
    // In a merged graph: which repository, at the start and wherever the flow crosses into another.
    const repo = repoChange(step, parent, workspaceId.startsWith('merged:'));
    const note = notes[step.id];
    return (
      <>
      <div className="gs-flow-row" data-found={found === key} aria-current={step.id === selectedId}>
        {folds ? (
          <button type="button" data-tip={open ? '아래 단계를 접습니다.' : '아래 단계를 펼칩니다.'} className="gs-flow-fold" aria-expanded={open} aria-label={`${nameOf(step)} ${open ? '접기' : '펼치기'}`} onClick={() => toggle(key, depth)}>
            {open ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
          </button>
        ) : (
          <span className="gs-flow-fold" />
        )}
        {repo && (
          <span className="gs-flow-repo" data-tip={parent ? `여기서 ${repo} 레포로 넘어갑니다.` : `${repo} 레포의 코드입니다.`}>
            {repo}
          </span>
        )}
        {step.layer && <span className="gs-flow-layer">{step.layer}</span>}
        <button type="button" className="gs-flow-name" data-tip={`눌러서 상세 정보를 봅니다.\n${step.file ?? nameOf(step)}`} onClick={() => onSelectNode(step.id)}>
          {/* Within one class, its name on every line says nothing new. */}
          {step.owner && parent && (parent.owner === step.owner || parent.label === step.owner) && parent.file === step.file ? step.label : nameOf(step)}
        </button>
        {step.place && step.place.id !== parent?.place?.id && <span className="gs-flow-place">{step.place.name}</span>}
        {step.relation && REASON[step.relation] && <span className="gs-feature-count">{REASON[step.relation]}</span>}
        {step.inferred && <span className="gs-feature-count gs-flow-guess">추정</span>}
        {step.again && (
          <button type="button" data-tip="앞에서 이미 펼친 코드입니다. 그 자리로 갑니다." className="gs-flow-again" onClick={() => reveal(step.id)}>
            펼친 곳 보기
          </button>
        )}
        <span className="gs-flow-end">
          {at && (
            <button type="button" className="gs-flow-file" data-tip={`편집기에서 엽니다.\n${at.file}${at.line ? `:${at.line}` : ''}`} onClick={() => onOpenEditor(at.file, at.line ?? undefined)}>
              <FileCode2 size={11} aria-hidden="true" />
              {shortFile(at.file)}
              {at.line ? `:${at.line}` : ''}
            </button>
          )}
          {!note && (
            <button type="button" className="gs-flow-file gs-flow-note-add" data-tip="이 코드에 메모를 남깁니다. 이 코드가 나오는 모든 그림과 흐름에 보입니다." aria-label={`${nameOf(step)} 메모`} onClick={() => setWriting(key)}>
              <StickyNote size={12} aria-hidden="true" />
            </button>
          )}
          {parent && (
            <button type="button" className="gs-flow-file" data-tip="이 코드를 시작점으로 흐름을 다시 봅니다." aria-label={`${nameOf(step)}부터 보기`} onClick={() => onStart(step.id)}>
              <LocateFixed size={12} aria-hidden="true" />
            </button>
          )}
        </span>
      </div>
      {showComments && comments[step.id] && <CommentStrip className="gs-flow-comment" text={comments[step.id]} />}
      {writing === key ? (
        <NoteEditor
          className="gs-flow-note"
          label={nameOf(step)}
          text={note?.text ?? ''}
          onSave={(text) => {
            setWriting(null);
            onSetNote(step.id, text);
          }}
          onCancel={() => setWriting(null)}
        />
      ) : (
        note && <NoteStrip className="gs-flow-note" text={note.text} onEdit={() => setWriting(key)} />
      )}
      </>
    );
  };
  const branch = (step: FlowStep, key: string, depth: number, parent: FlowStep | null): React.ReactNode => {
    const folds = step.children.length + step.helpers.length > 0;
    const helpers = `${key}/helpers`;
    const helpersOpen = toggled[helpers] ?? false;
    return (
      <li key={key}>
        {row(step, key, depth, parent, folds)}
        {folds && isOpen(key, depth) && (
          <ul>
            {shownSteps(step, showTables).map(([child, i]) => branch(child, `${key}/${i}`, depth + 1, step))}
            {step.helpers.length > 0 && (
              <li>
                <button type="button" data-tip="여러 곳에서 두루 쓰는 코드라 따로 묶었습니다. 눌러서 펼치거나 접습니다." className="gs-flow-helpers" aria-expanded={helpersOpen} onClick={() => setToggled((prev) => ({ ...prev, [helpers]: !helpersOpen }))}>
                  {helpersOpen ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
                  공통 코드 {step.helpers.length}개{!helpersOpen && `: ${step.helpers.map(nameOf).join(', ')}`}
                </button>
                {helpersOpen && <ul>{step.helpers.map((helper, i) => <li key={i}>{row(helper, `${helpers}/${i}`, depth + 1, step, false)}</li>)}</ul>}
              </li>
            )}
            {Boolean(step.more) && <li className="gs-feature-note">부르는 곳이 {step.more}개 더 있습니다.</li>}
          </ul>
        )}
      </li>
    );
  };

  return (
    <div className="gs-canvas-stage">
      <div className="gs-lens-toolbar">
        <div className="gs-nav-tabs" role="tablist" aria-label="흐름 방향">
          <button type="button" role="tab" data-tip="이 코드가 실행하는 것을 순서대로 봅니다." aria-selected={!up} className="gs-tab" onClick={() => setUp(false)}>
            <ArrowDownToLine size={13} aria-hidden="true" />
            <span>무엇을 실행하나</span>
          </button>
          <button type="button" role="tab" data-tip="이 코드를 부르는 곳을 API 주소나 화면까지 거슬러 봅니다." aria-selected={up} className="gs-tab" onClick={() => setUp(true)}>
            <ArrowUpFromLine size={13} aria-hidden="true" />
            <span>누가 쓰나</span>
          </button>
        </div>
        <button type="button" className="gs-chip" data-tip="모든 단계를 펼칩니다." onClick={() => setAll(true)}>
          모두 펼치기
        </button>
        <button type="button" className="gs-chip" data-tip="처음 두 단계만 남기고 접습니다." onClick={() => setAll(false)}>
          접기
        </button>
        <button type="button" className="gs-chip" data-tip={showComments ? '소스 코드의 주석을 단계 아래에 보여 주고 있습니다. 누르면 숨깁니다.' : '소스 코드의 주석을 숨겼습니다. 누르면 단계 아래에 보여 줍니다.'} aria-pressed={showComments} onClick={() => setShowComments((v) => !v)}>
          주석
        </button>
        {flow && reachesTable(flow.root) && (
          <button type="button" className="gs-chip" data-tip={showTables ? '모델이 저장되는 DB 테이블을 단계로 보여 주고 있습니다. 누르면 숨깁니다.' : 'DB 테이블 단계를 숨겼습니다. 누르면 다시 보여 줍니다.'} aria-pressed={showTables} onClick={() => setShowTables((v) => !v)}>
            DB 테이블
          </button>
        )}
        {flow && <span className="gs-feature-count">{flow.total}단계</span>}
      </div>
      <div className="gs-flow-tree" ref={listRef}>
        {error && <p className="gs-feature-note">{error}</p>}
        {!flow && loading && <p className="gs-feature-note">흐름을 찾는 중입니다…</p>}
        {flow && <ul>{branch(flow.root, '0', 0, null)}</ul>}
        {flow && flow.total === 0 && flow.root.helpers.length === 0 && (
          <p className="gs-feature-note">
            {up ? '이 코드를 부르는 곳을 찾지 못했습니다. 시작점이거나, 설정이나 문자열로 불리는 코드일 수 있습니다.' : '이 코드가 실행하는 다른 코드를 찾지 못했습니다. 위의 "누가 쓰나"를 눌러 보세요.'}
          </p>
        )}
        {flow?.cut && <p className="gs-feature-note">길어서 일부만 보입니다. 궁금한 줄 오른쪽의 표적 버튼을 누르면 거기서부터 이어서 봅니다.</p>}
      </div>
    </div>
  );
}
