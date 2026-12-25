// The call drawing. Cards are files; lines run from a method or address in one to what it calls in another.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CardsResult, CardsViewState, FeatureList, GraphSummary, HostBridge, LensRestore, MainChanges, ProjectChanges, SubgraphMode } from './../protocol';
import { Background, Controls, MiniMap, ReactFlow, type Node, type NodeChange as FlowChange, type ReactFlowInstance } from '@xyflow/react';
import { ArrowLeft, GitCompare, Maximize2, RefreshCw, RotateCcw, X } from 'lucide-react';
import { API_COLOR, CARD_WIDTH, edgesOf, fileNodeOf, layerColor, layoutCards, wayThrough, widthOf, type CardNode } from '../utils/cardLayout.js';
import type { CommentMap, NoteMap } from '../utils/notes.js';
import { removedKey, type CodeMap, type CodeView } from '../utils/codeView.js';
import { NoteEditor } from './NoteEditor.js';
import { serializeCardsToSvg } from '../utils/exportHelpers.js';
import { ChatTransferMenu } from './ChatTransferMenu.js';
import { EntryList, type EntryGroup } from './EntryList.js';
import { BesideEdge, FileCardNode, RepoBoxNode, RoutedEdge } from './FileCardNode.js';
import type { Point } from '../utils/route.js';
import { boxPlan, cardsAsk, commentIds, labelled, routesOf, singleName, unitChoices } from '../utils/drawing.js';
import type { RepoBox } from '../utils/repos.js';
import { BOX_NODE, boxAround, cleanMoves, dragTo, movedTo, type Moves } from '../utils/moves.js';
import { UnitPicker } from './UnitPicker.js';
import { ALL_UNITS, shownUnitIds } from '../utils/units.js';

const MAX_ENTRY_UNITS = 40;

const nodeTypes = { file: FileCardNode, repo: RepoBoxNode };
const edgeTypes = { beside: BesideEdge, routed: RoutedEdge };
// Below this, rows can no longer be read, so the drawing is moved around instead of shrunk.
const READABLE = 0.8;
const NO_COMMENTS: CommentMap = {};
const STATUS_NAME: Record<string, string> = { A: '새 파일', M: '바뀜', D: '삭제', R: '옮김', C: '복사', T: '종류 바뀜' };
const isDiff = (view: CodeView | undefined): boolean => Boolean(view && 'diff' in view);
/** The branch against main in a few words: `feature ↔ origin/main (앞 3 · 뒤 1)`. */
const whereText = (p: ProjectChanges): string =>
  `${p.branch ?? '(브랜치 없음)'} ↔ ${p.ref}${p.ahead || p.behind ? ` (${[p.ahead ? `앞 ${p.ahead}` : '', p.behind ? `뒤 ${p.behind}` : ''].filter(Boolean).join(' · ')})` : ''}`;
const compareTip = (p: ProjectChanges): string =>
  p.error
    ? `${p.project}: ${p.error}`
    : [
        `${p.project}: 지금 ${p.branch ?? '브랜치 없는 커밋'}을(를) ${p.ref}에서 갈라진 곳(${p.base})과 비교합니다. 커밋 안 한 수정과 새 파일도 들어갑니다.`,
        p.ahead ? `이 브랜치에만 있는 커밋 ${p.ahead}개가 비교에 들어갑니다.` : '이 브랜치에만 있는 커밋은 없습니다.',
        p.behind ? `${p.ref}에만 있는 커밋 ${p.behind}개는 PR처럼 비교에 들지 않습니다. 받아 오려면 pull이나 rebase를 하세요.` : '',
        p.fetched ? `${p.ref}는 방금 원격에서 받아 왔습니다.` : p.fetchError ? `원격에서 받지 못해 마지막으로 받은 ${p.ref}와 비교했습니다 (${p.fetchError}).` : ''
      ].filter(Boolean).join('\n');

const MODES = [
  ['community', '도메인', '도메인이나 지면 하나에서 중요한 파일들이 서로 어떻게 부르는지 봅니다.'],
  ['ego', '앞뒤 흐름', '고른 코드나 파일을 부르는 쪽(왼쪽)과 그것이 부르는 쪽(오른쪽)을 봅니다.'],
  ['blast', '영향 범위', '고른 코드를 고치면 영향을 받을 수 있는 곳을 API 주소까지 거슬러 봅니다.'],
  ['path', '둘 사이', '두 코드가 어떻게 이어지는지 가장 짧은 길을 찾습니다.']
] as const;

interface CardLensProps {
  bridge: HostBridge;
  workspaceId: string;
  summary: GraphSummary;
  mode: SubgraphMode;
  onChangeMode: (mode: SubgraphMode) => void;
  focusNodeId: string | null;
  onChangeFocusNode: (nodeId: string) => void;
  /** Several starts drawn together in 앞뒤 흐름 or 영향 범위; they count while the focus is one of them. */
  startIds: string[];
  onChangeStartIds: (ids: string[]) => void;
  externalTargetNodeId?: string | null;
  /** The domains picked here, or else the one last looked at in the features tab. */
  unitIds: string[];
  onChangeUnitIds: (unitIds: string[]) => void;
  /** A group of closely linked code, when Risk Radar or an agent asked for one. */
  communityId: string | null;
  onChangeCommunityId: (communityId: string | null) => void;
  onSelectNode: (nodeId: string) => void;
  onOpenEditor: (sourceFile: string, line?: number) => void;
  onRegisterExport: (fn: (() => Promise<void>) | null) => void;
  onToast: (message: string) => void;
  /** Lets the app read what is drawn here, to save it. */
  onRegisterView?: (read: (() => CardsViewState) | null) => void;
  restore?: LensRestore<CardsViewState> | null;
  /** Notes on code, by node id as this workspace names it. */
  notes: NoteMap;
  onSetNote: (id: string, text: string) => void;
}

export function CardLens({
  bridge, workspaceId, summary, mode, onChangeMode, focusNodeId, onChangeFocusNode, startIds, onChangeStartIds, externalTargetNodeId, unitIds, onChangeUnitIds,
  communityId, onChangeCommunityId, onSelectNode, onOpenEditor, onRegisterExport, onToast, onRegisterView, restore, notes, onSetNote
}: CardLensProps) {
  const [editing, setEditing] = useState<{ id: string; label: string; x: number; y: number } | null>(null);
  const [showComments, setShowComments] = useState(true);
  const [byLayer, setByLayer] = useState(false);
  const [boundaries, setBoundaries] = useState(false);
  // Read for the drawing they belong to; a new drawing waits for its own before it is laid out.
  const [comments, setComments] = useState<{ result: CardsResult; map: CommentMap } | null>(null);
  // Comments and notes folded to two lines; the rest show all their text.
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set<string>());
  const [depth, setDepth] = useState<number | null>(null);
  const [includeInferred, setIncludeInferred] = useState(true);
  const [targetNodeId, setTargetNodeId] = useState<string>(externalTargetNodeId ?? '');
  const [units, setUnits] = useState<FeatureList | null>(null);
  const [unitsAsked, setUnitsAsked] = useState(false);
  const [groups, setGroups] = useState<EntryGroup[]>([]);
  const [entryIds, setEntryIds] = useState<string[]>([]);
  const [found, setFound] = useState<{ drawing: string; result: CardsResult | null } | null>(null);
  const [nodes, setNodes] = useState<CardNode[]>([]);
  const [boxes, setBoxes] = useState<RepoBox[]>([]);
  // Cards and boxes dragged by hand, kept through the drawing laid out again until it is another drawing.
  const [moves, setMoves] = useState<Moves>({});
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<string[]>([]);
  // Code opened under rows, and the card it was opened in, kept where it was on screen while the drawing is laid out again.
  const [code, setCode] = useState<CodeMap>({});
  const anchorRef = useRef<{ file: string; x: number; y: number } | null>(null);
  // How the drawn code differs from main, read for the drawing it belongs to while the comparison is on.
  const [compare, setCompare] = useState(false);
  const [changes, setChanges] = useState<{ result: CardsResult; data: MainChanges | null; error?: string } | null>(null);
  const [outsideOpen, setOutsideOpen] = useState(false);
  const forceRef = useRef(false);
  const [hovered, setHovered] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [trail, setTrail] = useState<string[]>([]);
  const flowRef = useRef<ReactFlowInstance<Node> | null>(null);
  const merged = workspaceId.startsWith('merged:');
  const stageRef = useRef<HTMLDivElement>(null);
  // Opening more of the same drawing must not throw the view back to the start.
  const framedRef = useRef('');

  useEffect(() => {
    let stale = false;
    setUnitsAsked(false);
    setTrail([]);
    if (workspaceId.startsWith('document:')) {
      setUnits(null);
      setUnitsAsked(true);
      return;
    }
    bridge
      .request('features.list', { workspaceId })
      .then((list) => !stale && setUnits(list))
      .catch(() => !stale && setUnits(null))
      .finally(() => !stale && setUnitsAsked(true));
    return () => {
      stale = true;
    };
  }, [bridge, workspaceId]);

  useEffect(() => {
    if (externalTargetNodeId) setTargetNodeId(externalTargetNodeId);
  }, [externalTargetNodeId]);

  const choices = useMemo(() => unitChoices(units), [units]);
  const shownUnits = useMemo(() => {
    if (communityId) return [];
    return shownUnitIds(unitIds, choices);
  }, [communityId, unitIds, choices]);
  const allUnits = !communityId && unitIds.includes(ALL_UNITS);
  const findLinked = useCallback((ids: string[]) => bridge.request('features.linked', { workspaceId, ids }), [bridge, workspaceId]);
  const unitsKey = shownUnits.join('|');
  const shownCommunity = communityId ?? (shownUnits.length ? null : (summary.communities[0]?.id ?? null));
  const focusId = focusNodeId ?? summary.defaultFocusNodeId ?? summary.gods[0]?.id ?? '';
  // Within a domain, some of its addresses can be drawn by themselves.
  const entry = useMemo(() => {
    const known = mode === 'community' ? entryIds.filter((id) => groups.some((group) => group.entries.some((e) => e.id === id))) : [];
    return known.length ? known : null;
  }, [mode, entryIds, groups]);
  // Picking other code to look at leaves the starts behind.
  const starts = (mode === 'ego' || mode === 'blast') && startIds.length > 1 && startIds.includes(focusId) ? startIds : null;
  const about = entry ? `${entry.join('|')}|${depth}` : starts ? `${starts.join('|')}|${depth}` : mode === 'community' ? `${unitsKey}|${shownCommunity}` : mode === 'path' ? `${focusId}|${targetNodeId}` : `${focusId}|${depth}`;
  const drawing = `${workspaceId}|${mode}|${about}`;
  const result = found?.result ?? null;
  // The last drawing stays up until the next one is ready, but is not laid out as if it were that one.
  const current = found?.drawing === drawing;
  // A saved view's moves come back with its drawing; any other drawing starts where the layout puts it.
  useEffect(() => {
    const saved = pendingRef.current;
    setMoves(saved && Date.now() - saved.at < 5000 ? cleanMoves(saved.state.moves) : {});
  }, [drawing, byLayer, boundaries]);

  useEffect(() => {
    if (mode !== 'community' || !shownUnits.length) {
      setGroups([]);
      return;
    }
    let stale = false;
    // Every domain of a large project would be hundreds of requests for a list nobody reads whole.
    Promise.all(shownUnits.slice(0, MAX_ENTRY_UNITS).map((id) => bridge.request('features.unit', { workspaceId, id }).catch(() => null)))
      .then((found) => !stale && setGroups(found.flatMap((unit) => (unit?.entries.length ? [{ id: unit.id, name: unit.name, entries: unit.entries }] : []))))
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [bridge, workspaceId, mode, shownUnits]);
  const entryCount = groups.reduce((sum, group) => sum + group.entries.length, 0);
  const listed = mode === 'community' && (entryCount > 1 || groups.some((group) => group.entries.some((e) => e.type === 'endpoint')));

  // A saved view's opened cards, put back when its drawing comes up instead of being cleared.
  const pendingRef = useRef<{ state: CardsViewState; at: number } | null>(null);
  const viewRef = useRef<CardsViewState | null>(null);
  const noted = (found?.result?.cards ?? []).flatMap((card) => [fileNodeOf(card), ...card.rows.map((row) => row.id), ...card.more.map((row) => row.id)]).filter((id): id is string => Boolean(id && notes[id]));
  viewRef.current = { depth, includeInferred, targetNodeId, entryIds, expanded, opened: [...opened], columns: byLayer, ...(boundaries && { boundaries }), noted, ...(folded.size > 0 && { folded: [...folded] }), ...(Object.keys(moves).length > 0 && { moves }) };
  useEffect(() => {
    onRegisterView?.(() => viewRef.current!);
    return () => onRegisterView?.(null);
  }, [onRegisterView]);
  useEffect(() => {
    if (!restore) return;
    const { state } = restore;
    pendingRef.current = { state, at: Date.now() };
    setDepth(state.depth);
    setIncludeInferred(state.includeInferred);
    setTargetNodeId(state.targetNodeId);
    setEntryIds(state.entryIds);
    setExpanded(state.expanded);
    setOpened(new Set(state.opened));
    setByLayer(state.columns === true);
    setBoundaries(state.boundaries === true);
    setFolded(new Set(state.folded ?? []));
    setMoves(cleanMoves(state.moves));
  }, [restore]);

  useEffect(() => {
    // The drawing may change a few times while a saved view's project and picks load.
    // Only in those first seconds: later drawings start closed as before.
    const saved = pendingRef.current;
    if (saved && Date.now() - saved.at < 5000) {
      setOpened(new Set(saved.state.opened));
      setExpanded(saved.state.expanded);
    } else {
      setOpened(new Set());
      setExpanded([]);
    }
    setHovered(null);
  }, [drawing]);

  useEffect(() => {
    if (mode === 'community' && !unitsAsked) return;
    let stale = false;
    setLoading(true);
    bridge
      .request('graph.cards', cardsAsk({ workspaceId, mode, entry, starts, shownUnits, shownCommunity, focusId, targetNodeId, depth, includeInferred, expanded }))
      .then((next) => {
        if (stale) return;
        setFound({ drawing, result: next });
        if (!next?.cards.length) {
          setNodes([]);
          setBoxes([]);
        }
      })
      .catch((err) => !stale && onToast(err instanceof Error ? err.message : '그림을 만들지 못했습니다'))
      .finally(() => !stale && setLoading(false));
    return () => {
      stale = true;
    };
  }, [bridge, workspaceId, summary, mode, focusId, targetNodeId, shownUnits, shownCommunity, entry, starts, depth, includeInferred, expanded, unitsAsked, drawing, onToast]);

  const center = useCallback(
    (id: string) => {
      if (mode !== 'community' && focusId && focusId !== id) setTrail((prev) => [...prev.slice(-30), focusId]);
      onChangeFocusNode(id);
      if (mode !== 'ego' && mode !== 'blast') onChangeMode('ego');
    },
    [mode, focusId, onChangeFocusNode, onChangeMode]
  );

  const frame = useCallback((placed: CardNode[], whole: boolean, crossings: CardsResult['links'] = []) => {
    const stage = stageRef.current;
    const flow = flowRef.current;
    if (!stage || !flow || !placed.length) return;
    const { clientWidth: width, clientHeight: height } = stage;
    const left = Math.min(...placed.map((n) => n.position.x));
    const top = Math.min(...placed.map((n) => n.position.y));
    const right = Math.max(...placed.map((n) => n.position.x + (n.width ?? CARD_WIDTH)));
    const bottom = Math.max(...placed.map((n) => n.position.y + (n.height ?? 0)));
    const fit = Math.min(1, (width - 48) / (right - left), (height - 48) / (bottom - top));
    if (whole || fit >= READABLE) {
      void flow.setViewport({ zoom: fit, x: (width - (left + right) * fit) / 2, y: (height - (top + bottom) * fit) / 2 }, { duration: whole ? 200 : 0 });
      return;
    }
    const zoom = width < 620 ? READABLE : 0.85;
    // Along a side that does not fit, what was picked is in the middle: a card, or where one project calls another. Without either, reading starts at the top left.
    const picked = placed.find((n) => n.data.card.focus);
    const meeting = crossings.map((link) => placed.filter((n) => n.id === link.fromFile || n.id === link.toFile)).sort((a, b) => a[0].position.y - b[0].position.y);
    const seen = picked ? [picked] : (meeting[Math.floor(meeting.length / 2)] ?? []);
    const start = seen.length
      ? {
          x: (Math.min(...seen.map((n) => n.position.x)) + Math.max(...seen.map((n) => n.position.x)) + CARD_WIDTH) / 2,
          y: (Math.min(...seen.map((n) => n.position.y)) + Math.max(...seen.map((n) => n.position.y + (n.height ?? 0)))) / 2
        }
      : null;
    const along = (from: number, to: number, size: number, middle: number | null) => {
      if ((to - from) * zoom <= size - 48) return (size - (from + to) * zoom) / 2;
      if (middle === null) return 24 - from * zoom;
      return Math.min(24 - from * zoom, Math.max(size - 24 - to * zoom, size / 2 - middle * zoom));
    };
    void flow.setViewport({
      zoom,
      x: along(left, right, width, start?.x ?? null),
      y: along(top, bottom, height, start?.y ?? null)
    });
  }, []);

  useEffect(() => setCode({}), [workspaceId]);
  // Read through refs: the cards get this once, and a new one each time would lay the drawing out again.
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const codeRef = useRef(code);
  codeRef.current = code;
  const toggleCode = useCallback(
    (id: string) => {
      const node = nodesRef.current.find((n) => [...n.data.card.rows, ...n.data.card.more].some((row) => row.id === id));
      const keep = () => {
        anchorRef.current = node ? { file: node.id, x: node.position.x, y: node.position.y } : null;
      };
      if (codeRef.current[id] && !isDiff(codeRef.current[id])) {
        keep();
        setCode(({ [id]: _closed, ...rest }) => rest);
        return;
      }
      bridge
        .request('graph.code', { workspaceId, id })
        .then((view) => view)
        .catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }))
        .then((view) => {
          keep();
          setCode((prev) => ({ ...prev, [id]: view }));
        });
    },
    [bridge, workspaceId]
  );

  // The changed lines of a row against main, opened where its code would be.
  const changesRef = useRef<MainChanges | null>(null);
  const toggleDiff = useCallback(
    (id: string) => {
      const node = nodesRef.current.find((n) => [...n.data.card.rows, ...n.data.card.more].some((row) => row.id === id));
      const show = (view: CodeView) => {
        anchorRef.current = node ? { file: node.id, x: node.position.x, y: node.position.y } : null;
        setCode((prev) => ({ ...prev, [id]: view }));
      };
      if (isDiff(codeRef.current[id])) {
        anchorRef.current = node ? { file: node.id, x: node.position.x, y: node.position.y } : null;
        setCode(({ [id]: _closed, ...rest }) => rest);
        return;
      }
      const change = changesRef.current?.nodes[id];
      if (!change) return;
      if (change.whole || !change.lines.length) {
        // A file main does not have: all of this code is added.
        bridge
          .request('graph.code', { workspaceId, id })
          .then((view): CodeView => ({ diff: view.lines.map((text, i) => ['+', null, view.start + i, text]), more: view.more, title: `main에 없던 코드 · ${view.start}–${view.start + view.lines.length - 1}번째 줄`, line: view.start }))
          .catch((error: unknown): CodeView => ({ error: error instanceof Error ? error.message : String(error) }))
          .then(show);
        return;
      }
      const now = change.lines.filter((line) => line[0] === '+' || line[0] === ' ').map((line) => line[2] as number);
      const where = now.length ? `${now[0]}–${now[now.length - 1]}번째 줄 · ` : '';
      show({
        diff: change.lines, more: change.more, line: now[0] ?? null,
        title: change.status === 'added' ? `${where}main에 없던 코드` : `${where}main과 비교 · ${change.added}줄 추가 · ${change.removed}줄 삭제`
      });
    },
    [bridge, workspaceId]
  );
  const toggleRemoved = useCallback((file: string, name: string) => {
    const node = nodesRef.current.find((n) => n.id === file);
    const key = removedKey(file, name);
    anchorRef.current = node ? { file: node.id, x: node.position.x, y: node.position.y } : null;
    if (codeRef.current[key]) {
      setCode(({ [key]: _closed, ...rest }) => rest);
      return;
    }
    const gone = changesRef.current?.files[file]?.removed.find((r) => r.name === name);
    if (gone) setCode((prev) => ({ ...prev, [key]: { diff: gone.lines.map((text, i) => ['-', gone.line + i, null, text]), more: gone.more, title: `main에서 지운 코드 · main의 ${gone.line}번째 줄부터`, line: null } }));
  }, []);

  const toggleRows = useCallback((file: string) => {
    setOpened((prev) => {
      const next = new Set(prev);
      if (!next.delete(file)) next.add(file);
      return next;
    });
  }, []);
  // The editor opens where the note button was pressed, kept inside the drawing.
  const editNote = useCallback((id: string, label: string, at: { x: number; y: number }) => {
    const box = stageRef.current?.getBoundingClientRect();
    if (!box) return;
    setEditing({ id, label, x: Math.max(8, Math.min(at.x - box.left - 20, box.width - 320)), y: Math.max(8, Math.min(at.y - box.top + 14, box.height - 150)) });
  }, []);
  // The card a strip is on stays where it was on screen while it grows or shrinks.
  const toggleFold = useCallback((key: string) => {
    const id = key.slice(key.indexOf(':') + 1);
    const node = nodesRef.current.find((n) => n.id === id || [n.data.card.id, ...n.data.card.rows.map((row) => row.id), ...n.data.card.more.map((row) => row.id)].includes(id));
    anchorRef.current = node ? { file: node.id, x: node.position.x, y: node.position.y } : null;
    setFolded((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }, []);
  const goFurther = useCallback((side: 'up' | 'down', file: string) => setExpanded((prev) => [...prev, `${side}:${file}`]), []);

  useEffect(() => {
    if (!result?.cards.length || !current || !showComments || comments?.result === result) return;
    let stale = false;
    // A table with its columns on its card needs no comment listing them again.
    bridge
      .request('graph.comments', { workspaceId, ids: commentIds(result) })
      .then((map) => !stale && setComments({ result, map }))
      .catch(() => !stale && setComments({ result, map: {} }));
    return () => {
      stale = true;
    };
  }, [bridge, workspaceId, result, current, showComments, comments]);
  const shownComments = showComments && comments?.result === result ? comments.map : NO_COMMENTS;
  const commentsReady = !showComments || comments?.result === result;

  useEffect(() => {
    if (!compare || !result?.cards.length || !current || changes?.result === result) return;
    let stale = false;
    const ids = [...new Set(result.cards.filter((card) => !card.tables).flatMap((card) => [card.id, ...card.rows.map((row) => row.id), ...card.more.map((row) => row.id)]))];
    const force = forceRef.current;
    forceRef.current = false;
    bridge
      .request('graph.diff', { workspaceId, ids, force })
      .then((data) => !stale && setChanges({ result, data }))
      .catch((error: unknown) => !stale && setChanges({ result, data: null, error: error instanceof Error ? error.message : String(error) }));
    return () => {
      stale = true;
    };
  }, [bridge, workspaceId, result, current, compare, changes]);
  // Laid out once the comparison is there, since what it adds makes cards taller.
  const shownChanges = compare && changes?.result === result ? changes.data : null;
  changesRef.current = shownChanges;
  const changesReady = !compare || changes?.result === result;
  const turnCompare = () => {
    if (compare) setCode((prev) => Object.fromEntries(Object.entries(prev).filter(([, view]) => !isDiff(view))));
    setOutsideOpen(false);
    setChanges(null);
    setCompare((v) => !v);
  };
  const compareAgain = () => {
    forceRef.current = true;
    setCode((prev) => Object.fromEntries(Object.entries(prev).filter(([, view]) => !isDiff(view))));
    setChanges(null);
  };
  const tally = useMemo(() => {
    if (!shownChanges) return null;
    const all = Object.values(shownChanges.nodes);
    return {
      modified: all.filter((c) => c.status === 'modified').length,
      added: all.filter((c) => c.status === 'added').length,
      removed: Object.values(shownChanges.files).reduce((sum, f) => sum + f.removed.length, 0),
      outside: shownChanges.projects.reduce((sum, p) => sum + (p.outsideCount ?? 0), 0)
    };
  }, [shownChanges]);

  // Which box each card goes in: repositories when merged, and with boundaries the tables apart and each box named by its role.
  const plan = useMemo(() => (result ? boxPlan(result.cards, merged, boundaries, singleName(units, summary.workspaceName), units) : null), [result, merged, boundaries, units, summary.workspaceName]);
  const keyOf = plan?.keyOf;

  useEffect(() => {
    if (!result?.cards.length || !current || !commentsReady || !changesReady) return;
    const ends = new Set(edgesOf(result, opened, null).flatMap((e) => [`${e.source}|${e.sourceHandle}`, `${e.target}|${e.targetHandle}`]));
    let stale = false;
    void layoutCards(result, opened, plan, notes, shownComments, byLayer, code, shownChanges, folded).then(({ places, boxes }) => {
      if (stale) return;
      setBoxes(labelled(boxes, plan));
      const placed: CardNode[] = result.cards.map((card) => {
        const place = places.get(card.file) ?? { x: 0, y: 0, height: 120 };
        return {
          id: card.file, type: 'file', position: { x: place.x, y: place.y }, width: widthOf(card, opened.has(card.file), code, shownChanges), height: place.height,
          data: { card, open: opened.has(card.file), ends, lit: null, onHover: setHovered, onPick: onSelectNode, onCenter: center, onOpenEditor, onToggleRows: toggleRows, onFurther: goFurther, notes, comments: shownComments, folded, onToggleFold: toggleFold, onEditNote: editNote, code, onToggleCode: toggleCode, changes: shownChanges, onToggleDiff: toggleDiff, onToggleRemoved: toggleRemoved }
        };
      });
      setNodes(placed);
      // The card whose code was opened or closed stays where it was on screen.
      const anchor = anchorRef.current;
      anchorRef.current = null;
      const moved = anchor && placed.find((n) => n.id === anchor.file);
      const flow = flowRef.current;
      if (moved && flow) {
        const { x, y, zoom } = flow.getViewport();
        void flow.setViewport({ zoom, x: x - (moved.position.x - anchor.x) * zoom, y: y - (moved.position.y - anchor.y) * zoom });
      }
      // The list beside it takes room away, so the view is set again once it is there.
      if (framedRef.current !== `${drawing}|${listed}`) {
        framedRef.current = `${drawing}|${listed}`;
        const crossings = result.links.filter((link) => link.relation === 'calls_api');
        requestAnimationFrame(() => frame(placed, false, crossings));
      }
    });
    return () => {
      stale = true;
    };
  }, [result, current, commentsReady, changesReady, shownComments, shownChanges, folded, toggleFold, opened, drawing, listed, plan, notes, onSelectNode, center, onOpenEditor, toggleRows, goFurther, frame, editNote, byLayer, code, toggleCode, toggleDiff, toggleRemoved]);

  const lit = useMemo(() => (result && hovered ? wayThrough(result, hovered) : null), [result, hovered]);
  const placedNodes = useMemo(() => nodes.map((n) => (moves[n.id] ? { ...n, position: movedTo(n.position, moves, n.id) } : n)), [nodes, moves]);
  const shownBoxes = useMemo(() => {
    if (!Object.keys(moves).length) return boxes;
    const cards = placedNodes.map((n) => ({ id: n.id, x: n.position.x, y: n.position.y, width: n.width ?? 0, height: n.height ?? 0 }));
    return boxes.map((box) => boxAround(box, moves, cards, keyOf));
  }, [boxes, moves, placedNodes, keyOf]);
  const shownNodes = useMemo(() => placedNodes.map((n) => (n.data.lit === lit ? n : { ...n, data: { ...n.data, lit } })), [placedNodes, lit]);
  // Each line around the cards in its way, found again when cards move but not while one is being dragged.
  const [dragging, setDragging] = useState(false);
  const routes = useMemo(() => {
    if (!result || !placedNodes.length || dragging) return new Map<string, Point[]>();
    return routesOf(result, placedNodes, opened);
  }, [result, placedNodes, opened, dragging]);
  const edges = useMemo(
    () => (result && nodes.length ? edgesOf(result, opened, lit).map((e) => (e.type === 'beside' ? e : { ...e, type: 'routed', data: { points: routes.get(e.id) } })) : []),
    [result, nodes.length, opened, lit, routes]
  );
  // Behind the cards: one box per repository, when the drawing reaches into more than one.
  const drawn = useMemo<Node[]>(
    () => [
      // Dragged by its name; the rest of it lets the drawing be panned through it.
      ...shownBoxes.map((box) => ({
        id: `${BOX_NODE}${box.repo}`, type: 'repo', position: { x: box.x, y: box.y }, width: box.width, height: box.height, zIndex: -1,
        dragHandle: '.gs-repo-box-name', style: { pointerEvents: 'none' as const }, selectable: false, focusable: false, data: { repo: box.repo, label: box.label ?? box.repo },
        measured: { width: box.width, height: box.height }
      })),
      // Their size is known before they are drawn; React Flow needs it to drag them.
      ...shownNodes.map((n) => ({ ...n, measured: { width: n.width, height: n.height } }))
    ],
    [shownBoxes, shownNodes]
  );
  const drawnRef = useRef(drawn);
  drawnRef.current = drawn;
  // A card dragged goes alone; a box dragged takes its cards along. Each step is counted from where the drag began.
  const dragRef = useRef<{ id: string; from: { x: number; y: number }; moves: Moves } | null>(null);
  const movesRef = useRef(moves);
  movesRef.current = moves;
  const keyOfRef = useRef(keyOf);
  keyOfRef.current = keyOf;
  const onNodesChange = useCallback((changes: FlowChange[]) => {
    for (const change of changes) {
      if (change.type !== 'position') continue;
      if (!change.dragging) {
        dragRef.current = null;
        setDragging(false);
        continue;
      }
      setDragging(true);
      if (!change.position) continue;
      if (dragRef.current?.id !== change.id) {
        const from = drawnRef.current.find((n) => n.id === change.id)?.position;
        if (!from) continue;
        dragRef.current = { id: change.id, from, moves: movesRef.current };
      }
      const { id, from, moves: before } = dragRef.current;
      setMoves(dragTo(before, id, from, change.position, nodesRef.current.map((n) => n.id), keyOfRef.current));
    }
  }, []);

  const handleExport = useCallback(async () => {
    if (!result) return;
    const res = await bridge.saveExport({ filename: `graphify-${mode}.svg`, mimeType: 'image/svg+xml', content: serializeCardsToSvg(placedNodes, edgesOf(result, opened, null).map((e) => ({ ...e, data: { points: routes.get(e.id) } })), shownBoxes, notes, shownComments, code, shownChanges, folded), encoding: 'utf8' });
    if (res.saved) onToast(`graphify-${mode}.svg로 저장했습니다`);
  }, [bridge, mode, placedNodes, shownBoxes, notes, shownComments, result, opened, onToast, code, shownChanges, routes, folded]);
  useEffect(() => {
    onRegisterExport(nodes.length ? handleExport : null);
    return () => onRegisterExport(null);
  }, [onRegisterExport, handleExport, nodes.length]);

  const candidates = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of summary.gods) map.set(g.id, g.label);
    for (const c of summary.communities) for (const n of c.topNodes) map.set(n.id, n.label);
    if (targetNodeId && !map.has(targetNodeId)) map.set(targetNodeId, '고른 코드');
    return [...map];
  }, [summary.gods, summary.communities, targetNodeId]);

  const layers = [...new Set((result?.cards ?? []).map((card) => card.layer).filter((layer): layer is string => Boolean(layer)))];
  const empty = !loading && result !== null && result.cards.length === 0;
  return (
    <div className="gs-canvas-stage">
      <div className="gs-lens-toolbar">
        <div className="gs-nav-tabs" role="tablist" aria-label="그림 종류">
          {MODES.map(([id, label, tip]) => (
            <button key={id} type="button" role="tab" data-tip={tip} aria-selected={mode === id} className="gs-tab" onClick={() => onChangeMode(id)}>
              {label}
            </button>
          ))}
        </div>

        {mode === 'community' && units && choices.length > 0 && (
          <UnitPicker
            list={units}
            choices={choices}
            picked={shownUnits}
            all={allUnits}
            findLinked={workspaceId.startsWith('merged:') ? findLinked : null}
            other={communityId ? (summary.communities.find((c) => c.id === communityId)?.label ?? '코드 묶음') : null}
            onPick={(ids) => {
              onChangeCommunityId(null);
              setEntryIds([]);
              onChangeUnitIds(ids);
            }}
          />
        )}
        {mode === 'community' && unitsAsked && !choices.length && (
          <select data-tip="그릴 코드 묶음을 고릅니다." aria-label="그릴 코드 묶음" className="gs-select" value={shownCommunity ?? ''} onChange={(e) => onChangeCommunityId(e.target.value)}>
            {summary.communities.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        )}

        {starts && !entry && (
          <button type="button" className="gs-chip" aria-pressed="true" data-tip="고정한 코드 여럿을 시작점으로 한 그림에 그리고 있습니다. 누르면 가운데 코드 하나만 그립니다." onClick={() => onChangeStartIds([])}>
            시작점 {starts.length}개 함께 <X size={11} aria-hidden="true" />
          </button>
        )}
        {(mode === 'ego' || mode === 'blast' || entry) && (
          <div className="gs-depth" role="group" aria-label="몇 파일 떨어진 곳까지">
            {!entry && trail.length > 0 && (
              <button
                type="button"
                className="gs-btn"
                data-tip="바로 전에 가운데 두었던 코드로 돌아갑니다."
                onClick={() => {
                  onChangeFocusNode(trail[trail.length - 1]);
                  setTrail((prev) => prev.slice(0, -1));
                }}
              >
                <ArrowLeft size={13} aria-hidden="true" />
                <span>이전</span>
              </button>
            )}
            <span>깊이</span>
            <button type="button" className="gs-chip" data-tip="한눈에 들어오는 만큼만 그립니다." aria-pressed={depth === null} onClick={() => setDepth(null)}>
              자동
            </button>
            {[1, 2, 3].map((d) => (
              <button key={d} type="button" className="gs-chip" data-tip={`파일을 ${d}번 건너간 곳까지 그립니다. 클수록 복잡해집니다.`} aria-pressed={depth === d} onClick={() => setDepth(d)}>
                {d}
              </button>
            ))}
          </div>
        )}

        {mode === 'path' && (
          <select data-tip="길을 찾을 도착 코드를 고릅니다." aria-label="도착 코드" className="gs-select" value={targetNodeId} onChange={(e) => setTargetNodeId(e.target.value)}>
            <option value="">도착 코드 고르기</option>
            {candidates.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        )}

        <button type="button" className="gs-chip" data-tip={includeInferred ? '이름으로 짐작한 호출도 점선으로 그리고 있습니다. 누르면 숨깁니다.' : '이름으로 짐작한 호출을 숨겼습니다. 누르면 다시 그립니다.'} aria-pressed={includeInferred} onClick={() => setIncludeInferred((v) => !v)}>
          추정 포함
        </button>
        <button type="button" className="gs-chip" data-tip={showComments ? '소스 코드의 주석을 카드에 보여 주고 있습니다. 누르면 숨깁니다.' : '소스 코드의 주석을 숨겼습니다. 누르면 카드에 보여 줍니다.'} aria-pressed={showComments} onClick={() => setShowComments((v) => !v)}>
          주석
        </button>
        <button type="button" className="gs-chip" data-tip={byLayer ? '카드를 레이어별 열에 세웠습니다: 화면 → API 호출 → 처리 → 서비스 → 저장소 → 모델 → DB 테이블. 레이어를 모르는 파일은 이어진 파일 옆에 섭니다. 누르면 선이 짧아지게 자유롭게 놓습니다.' : '카드를 선이 짧아지게 자유롭게 놓고, DB 테이블만 맨 오른쪽에 둡니다. 누르면 화면부터 DB까지 레이어별 열에 세웁니다.'} aria-pressed={byLayer} onClick={() => setByLayer((v) => !v)}>
          열 맞추기
        </button>
        <button type="button" className="gs-chip" data-tip={boundaries ? 'FE · BE · DB 경계를 상자로 보여 주고 있습니다. 상자마다 역할과 레포 이름이 붙고, 왼쪽부터 FE, BE, DB 순서로 섭니다. 역할은 기능 탭이 레포를 나눈 방식(Django·FastAPI는 BE, 웹·앱은 FE)으로 정하고, 둘 다이거나 알 수 없으면 레포 이름만 씁니다. 누르면 끕니다.' : '레포 하나를 그려도 코드와 DB 테이블을 상자로 나누고, 상자마다 FE · BE · DB 역할을 붙여 왼쪽부터 그 순서로 세웁니다. 경계를 넘는 호출선이 상자 테두리를 가로지릅니다.'} aria-pressed={boundaries} onClick={() => setBoundaries((v) => !v)}>
          경계
        </button>
        <button type="button" className="gs-chip" data-tip={compare ? 'main과 다른 코드를 카드에 표시하고 있습니다. 누르면 끕니다.' : '이 그림의 코드가 main과 어떻게 다른지 봅니다: 새 코드, 바뀐 코드, 지운 코드. origin의 main을 받아 와서, 이 브랜치가 main에서 갈라진 곳과 지금 파일(커밋 안 한 수정 포함)을 비교합니다. PR에 나올 변경과 같습니다.'} aria-pressed={compare} onClick={turnCompare}>
          <GitCompare size={12} aria-hidden="true" /> main 비교
        </button>
        {compare && changes && (
          <button type="button" className="gs-chip" data-tip="origin의 main을 지금 다시 받아 와서 비교합니다." aria-label="main과 다시 비교" onClick={compareAgain}>
            <RefreshCw size={12} aria-hidden="true" />
          </button>
        )}
        {Object.keys(moves).length > 0 && (
          <button type="button" className="gs-chip" data-tip="끌어서 옮긴 카드와 레포 상자를 처음 놓인 자리로 되돌립니다." onClick={() => setMoves({})}>
            <RotateCcw size={12} aria-hidden="true" /> 배치 되돌리기
          </button>
        )}

        <div className="gs-depth" style={{ marginInlineStart: 'auto' }}>
          {(mode !== 'community' || shownCommunity || entry?.length === 1) && (
            <ChatTransferMenu
              bridge={bridge}
              workspaceId={workspaceId}
              packetRequest={{
                workspaceId, kind: 'subgraph', subgraphMode: entry ? 'ego' : mode, nodeId: entry?.[0] ?? (mode === 'community' ? undefined : focusId || undefined),
                targetNodeId: mode === 'path' ? targetNodeId || undefined : undefined, communityId: mode === 'community' && !entry ? (shownCommunity ?? undefined) : undefined, depth: depth ?? result?.depth ?? 2
              }}
              defaultTemplate={mode === 'blast' ? 'refactor' : mode === 'path' ? 'trace' : 'explain'}
              onToast={onToast}
            />
          )}
          <button type="button" className="gs-btn" data-tip="그림 전체가 보이게 크기를 맞춥니다." onClick={() => frame(placedNodes, true)}>
            <Maximize2 size={13} aria-hidden="true" />
            <span>전체 보기</span>
          </button>
        </div>
      </div>

      <div className="gs-cards-body">
      {listed && <EntryList groups={groups} selected={entry ?? []} onSelect={setEntryIds} />}
      <div className="gs-flow-viewport" ref={stageRef}>
        {loading && (
          <div className="gs-progress-pill" role="status" aria-live="polite">
            그리는 중…
          </div>
        )}
        {editing && (
          <NoteEditor
            key={editing.id}
            className="gs-note-editor--floating"
            style={{ insetInlineStart: editing.x, insetBlockStart: editing.y }}
            label={editing.label}
            text={notes[editing.id]?.text ?? ''}
            onSave={(text) => {
              setEditing(null);
              onSetNote(editing.id, text);
            }}
            onCancel={() => setEditing(null)}
          />
        )}
        {(empty || (!loading && !result)) && (
          <p className="gs-cards-empty">
            {mode === 'path' && !targetNodeId ? '도착 코드를 고르면 둘 사이를 그립니다.' : mode === 'path' ? '두 코드가 이어지지 않습니다.' : mode === 'community' ? '이 안에서는 파일끼리 부르는 곳을 찾지 못했습니다.' : '위쪽 검색창에서 API 주소, 함수, 파일을 찾아 고르세요.'}
          </p>
        )}
        <ReactFlow
          nodes={empty || !result ? [] : drawn}
          edges={empty ? [] : edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onInit={(instance) => {
            flowRef.current = instance;
          }}
          onNodesChange={onNodesChange}
          nodesDraggable
          nodeDragThreshold={4}
          nodesConnectable={false}
          elementsSelectable={false}
          panOnScroll
          minZoom={0.15}
          maxZoom={1.6}
          proOptions={{ hideAttribution: true }}
          ariaLabelConfig={{ 'controls.zoomIn.ariaLabel': '크게 봅니다.', 'controls.zoomOut.ariaLabel': '작게 봅니다.', 'controls.fitView.ariaLabel': '그림 전체가 보이게 크기를 맞춥니다.' }}
        >
          <Background gap={20} size={1} color="var(--gs-border)" />
          <Controls showInteractive={false} />
          {nodes.length > 8 && <MiniMap pannable zoomable style={{ width: 130, height: 90, background: 'var(--gs-surface)', border: '1px solid var(--gs-border)' }} nodeColor={(n) => (n.type === 'repo' ? 'transparent' : layerColor((n as CardNode).data.card.layer))} />}
        </ReactFlow>
        {compare && outsideOpen && shownChanges && (
          <div className="gs-diff-panel nowheel" role="dialog" aria-label="그림 밖에서 바뀐 파일">
            <div className="gs-diff-panel-head">
              <span>그림 밖에서 main과 다른 파일</span>
              <button type="button" className="gs-mini-btn" data-tip="목록을 닫습니다." aria-label="닫기" onClick={() => setOutsideOpen(false)}>
                <X size={11} aria-hidden="true" />
              </button>
            </div>
            <ul>
              {shownChanges.projects.flatMap((p) => (p.outside ?? []).map((file) => (
                <li key={`${p.project}|${file.path}`}>
                  <b className={`gs-diff-status gs-diff-status--${file.status.toLowerCase()}`}>{STATUS_NAME[file.status] ?? file.status}</b>
                  {file.status === 'D' ? <span>{file.path}</span> : (
                    <button type="button" data-tip="편집기에서 엽니다." onClick={() => onOpenEditor(file.path)}>
                      {file.path}
                    </button>
                  )}
                </li>
              )))}
            </ul>
            {shownChanges.projects.some((p) => (p.outsideCount ?? 0) > (p.outside?.length ?? 0)) && <p>앞의 것만 보입니다.</p>}
          </div>
        )}
        {result && result.cards.length > 0 && (
          <div className="gs-cards-legend">
            {compare && (
              <span className="gs-diff-legend" data-tip={changes?.data ? changes.data.projects.map(compareTip).join('\n') : undefined}>
                {!changes ? 'main과 비교하는 중…' : changes.error ? `main과 비교하지 못했습니다: ${changes.error}` : tally && (
                  <>
                    {changes.data?.projects.some((p) => p.error) && <em className="gs-diff-warn">{changes.data.projects.find((p) => p.error)?.error}</em>}
                    {changes.data?.projects.some((p) => p.fetchError) && <em className="gs-diff-warn">원격 main을 받지 못했습니다</em>}
                    <span className="gs-diff-where">{changes.data?.projects.filter((p) => !p.error).map(whereText).join(' · ')}</span>
                    {changes.data?.projects.some((p) => (p.behind ?? 0) > 0) && <em className="gs-diff-warn">main에만 있는 커밋은 비교에 들지 않습니다</em>}
                    {!tally.modified && !tally.added && !tally.removed ? (
                      <span>· 그린 코드는 main과 같습니다</span>
                    ) : (
                      <>
                    <i className="gs-diff-swatch gs-diff-swatch--modified" />바뀐 코드 {tally.modified}
                    <i className="gs-diff-swatch gs-diff-swatch--added" />새 코드 {tally.added}
                    <i className="gs-diff-swatch gs-diff-swatch--removed" />지운 코드 {tally.removed}
                      </>
                    )}
                    {tally.outside > 0 && (
                      <button type="button" className="gs-diff-outside" data-tip="그림에 카드가 없지만 main과 다른 파일을 봅니다. 누르면 편집기에서 열 수 있습니다." onClick={() => setOutsideOpen((v) => !v)}>
                        그림 밖 바뀐 파일 {tally.outside}
                      </button>
                    )}
                  </>
                )}
              </span>
            )}
            {layers.map((layer) => (
              <span key={layer}>
                <i style={{ background: layerColor(layer) }} />
                {layer}
              </span>
            ))}
            {boxes.length > 0 && (
              <span>
                <i className="gs-repo-swatch" />
                {boundaries ? `경계 ${boxes.map((box) => box.label ?? box.repo).join(' | ')}` : `레포 ${boxes.length}개`}
              </span>
            )}
            {result.links.some((link) => link.relation === 'calls_api') && (
              <span>
                <i style={{ background: API_COLOR, inlineSize: 14, blockSize: 3, verticalAlign: 'middle' }} />
                API로 이어짐
              </span>
            )}
            <span>
              파일 {result.cards.length}개{result.hidden > 0 && ` · 나머지 ${result.hidden}개는 생략`}
              {listed && !entry && ' · 빠진 것은 목록에서 고르세요'}
            </span>
          </div>
        )}
      </div>
      </div>
    </div>
  );
}
