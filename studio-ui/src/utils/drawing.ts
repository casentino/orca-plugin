// What a call drawing asks the engine for, how its cards are boxed and its lines found: shared by the window and by
// the export that runs with no window (views_export), so both draw a saved view the same way.
import type { CardsResult, CardsViewState, FeatureList, SavedView, SubgraphMode } from './../protocol';
import { edgesOf, layoutCards, middlesOf, widthOf, type CardNode } from './cardLayout.js';
import { boxLabel, keyOfCards, rolesOf, type BoxPlan, type RepoBox } from './repos.js';
import { boxAround, cleanMoves, movedTo } from './moves.js';
import { routeWires, type Point, type Wire } from './route.js';
import { serializeCardsToSvg } from './exportHelpers.js';
import { shownUnitIds } from './units.js';
import type { CommentMap, NoteMap } from './notes.js';

export interface CardsAsk {
  workspaceId: string;
  mode: SubgraphMode;
  includeInferred: boolean;
  expanded: string[];
  nodeId?: string;
  nodeIds?: string[];
  targetNodeId?: string;
  unitIds?: string[];
  communityId?: string;
  depth?: number;
}

/** The engine's question for a drawing: addresses picked in a domain, several starts, a domain or group, or one code. */
export function cardsAsk(p: {
  workspaceId: string; mode: SubgraphMode; entry: string[] | null; starts: string[] | null; shownUnits: string[]; shownCommunity: string | null;
  focusId: string; targetNodeId: string; depth: number | null; includeInferred: boolean; expanded: string[];
}): CardsAsk {
  const depth = p.depth ?? undefined;
  return {
    workspaceId: p.workspaceId, mode: p.entry ? 'ego' : p.mode, includeInferred: p.includeInferred, expanded: p.expanded,
    ...(p.entry ? { nodeIds: p.entry, depth } : p.starts ? { nodeIds: p.starts, depth } : p.mode === 'community' ? { unitIds: p.shownUnits, communityId: p.shownCommunity ?? undefined } : { nodeId: p.focusId, targetNodeId: p.mode === 'path' ? p.targetNodeId : undefined, depth })
  };
}

/** Domains to pick from: a project's own, or every one when it has only shared code. */
export const unitChoices = (units: FeatureList | null) => {
  const own = (units?.units ?? []).filter((unit) => unit.kind !== 'shared');
  return own.length ? own : (units?.units ?? []);
};

/** How the cards are boxed. A merged graph boxes each repository; boundaries box a single project too, put the tables in a
 * box of their own and name each box's role. `single` is the one project's name. */
export function boxPlan(cards: CardsResult['cards'], merged: boolean, boundaries: boolean, single: string, units: FeatureList | null): BoxPlan | null {
  if (!merged && !boundaries) return null;
  return { keyOf: keyOfCards(cards, merged ? null : single), names: units?.repos ?? {}, ...(boundaries && { roles: rolesOf(units?.areas ?? []) }) };
}
/** The project's name as the features tab knows it, which is how its role is found. */
export const singleName = (units: FeatureList | null, workspaceName: string): string => units?.areas[0]?.project ?? workspaceName;

/** Each box with the name it shows. */
export const labelled = (boxes: RepoBox[], plan: BoxPlan | null): RepoBox[] => boxes.map((box) => ({ ...box, label: boxLabel(box.repo, plan?.roles, plan?.names) }));

/** Each line around the cards in its way, by edge id. */
export function routesOf(result: CardsResult, placed: CardNode[], opened: Set<string>): Map<string, Point[]> {
  const byId = new Map(placed.map((n) => [n.id, n]));
  const middles = new Map(placed.map((n) => [n.id, middlesOf(n.data.card, n.data.open, n.data.notes, n.data.comments, n.data.code, n.data.changes ?? null, n.data.folded)]));
  const wires: Wire[] = [];
  for (const e of edgesOf(result, opened, null)) {
    const from = byId.get(e.source);
    const to = byId.get(e.target);
    if (e.type === 'beside' || !from || !to) continue;
    const fromY = middles.get(from.id)?.get(String(e.sourceHandle).slice('out:'.length));
    const toY = middles.get(to.id)?.get(String(e.targetHandle).slice('in:'.length));
    if (fromY === undefined || toY === undefined) continue;
    wires.push({ id: e.id, from: { x: from.position.x + (from.width ?? 0), y: from.position.y + fromY }, to: { x: to.position.x, y: to.position.y + toY } });
  }
  return routeWires(placed.map((n) => ({ x: n.position.x, y: n.position.y, width: n.width ?? 0, height: n.height ?? 0 })), wires);
}

/** The ids whose source comments a drawing shows: a table with its columns on its card needs none. */
export const commentIds = (result: CardsResult): string[] =>
  result.cards.filter((card) => !card.columns?.length).flatMap((card) => [fileNodeId(card), ...card.rows.map((row) => row.id), ...card.more.map((row) => row.id)]).filter((id): id is string => Boolean(id));
const fileNodeId = (card: CardsResult['cards'][number]): string | null => ([...card.rows, ...card.more].some((row) => row.id === card.id) ? null : card.id);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Ask = (method: string, params: Record<string, unknown>) => Promise<any>;
const MAX_ENTRY_UNITS = 40;

/** A saved call drawing as SVG, drawn as the window draws it when the view is opened: no code opened and no main comparison,
 * which a saved view does not keep. `ask` runs one of the studio's requests. */
export async function savedViewSvg(ask: Ask, workspaceId: string, workspaceName: string, view: SavedView): Promise<{ svg: string; cards: number; boxes: string[] }> {
  if (view.lens !== 'dag') throw new Error('SVG로 내보낼 수 있는 것은 호출 그림(lens dag)뿐입니다.');
  const state: CardsViewState = { depth: null, includeInferred: true, targetNodeId: '', entryIds: [], expanded: [], opened: [], ...view.cards };
  const mode: SubgraphMode = view.dagMode ?? 'community';
  const units: FeatureList | null = workspaceId.startsWith('document:') ? null : await ask('features.list', { workspaceId }).catch(() => null);
  const choices = unitChoices(units);
  const shownUnits = view.dagCommunityId ? [] : shownUnitIds(view.drawnUnitIds ?? [], choices);
  // Only for what was not picked: a start, or in a domain drawing the group to draw.
  const needSummary = mode === 'community' ? !view.dagCommunityId && !shownUnits.length : !view.dagFocusNodeId;
  const summary = needSummary ? await ask('graph.summary', { workspaceId, language: view.language ?? undefined, folder: view.folder ?? undefined }) : null;
  const focusId = view.dagFocusNodeId ?? summary?.defaultFocusNodeId ?? summary?.gods?.[0]?.id ?? '';
  const shownCommunity = view.dagCommunityId ?? (shownUnits.length ? null : (summary?.communities?.[0]?.id ?? null));
  let entry: string[] | null = null;
  if (mode === 'community' && state.entryIds.length && shownUnits.length) {
    const found = await Promise.all(shownUnits.slice(0, MAX_ENTRY_UNITS).map((id) => ask('features.unit', { workspaceId, id }).catch(() => null)));
    const known = state.entryIds.filter((id) => found.some((unit) => unit?.entries.some((e: { id: string | null }) => e.id === id)));
    entry = known.length ? known : null;
  }
  const startIds = view.dagStartIds ?? [];
  const starts = (mode === 'ego' || mode === 'blast') && startIds.length > 1 && startIds.includes(focusId) ? startIds : null;
  const targetNodeId = state.targetNodeId || view.dagTargetNodeId || '';
  const result: CardsResult | null = await ask('graph.cards', { ...cardsAsk({ workspaceId, mode, entry, starts, shownUnits, shownCommunity, focusId, targetNodeId, depth: state.depth, includeInferred: state.includeInferred, expanded: state.expanded }) });
  if (!result?.cards.length) throw new Error('이 화면은 지금 그릴 카드가 없습니다. 창에서 열어 확인해 주세요.');
  const comments: CommentMap = await ask('graph.comments', { workspaceId, ids: commentIds(result) }).catch(() => ({}));
  const notes: NoteMap = workspaceId.startsWith('document:') ? {} : ((await ask('notes.list', { workspaceId }).catch(() => null))?.notes ?? {});
  const opened = new Set(state.opened);
  const plan = boxPlan(result.cards, workspaceId.startsWith('merged:'), state.boundaries === true, singleName(units, workspaceName), units);
  const folded = new Set(state.folded ?? []);
  const { places, boxes } = await layoutCards(result, opened, plan, notes, comments, state.columns === true, {}, null, folded);
  const moves = cleanMoves(state.moves);
  const placed = result.cards.map((card) => {
    const place = places.get(card.file) ?? { x: 0, y: 0, height: 120 };
    const open = opened.has(card.file);
    return { id: card.file, type: 'file', position: movedTo({ x: place.x, y: place.y }, moves, card.file), width: widthOf(card, open), height: place.height, data: { card, open, notes, comments, code: {}, changes: null, folded } } as unknown as CardNode;
  });
  const cards = placed.map((n) => ({ id: n.id, x: n.position.x, y: n.position.y, width: n.width ?? 0, height: n.height ?? 0 }));
  const shownBoxes = labelled(Object.keys(moves).length ? boxes.map((box) => boxAround(box, moves, cards, plan?.keyOf)) : boxes, plan);
  const routes = routesOf(result, placed, opened);
  const edges = edgesOf(result, opened, null).map((e) => ({ ...e, data: { points: routes.get(e.id) } }));
  return { svg: serializeCardsToSvg(placed, edges, shownBoxes, notes, comments, {}, null, folded), cards: placed.length, boxes: shownBoxes.map((box) => box.label ?? box.repo) };
}
