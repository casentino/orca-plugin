// Turns the files and calls from the engine into a drawing: where each card sits, and which row a line leaves from.
import type { CardRow, CardsResult, FileCard, MainChanges, RemovedCode } from './../protocol';
import type { Edge, MarkerType, Node } from '@xyflow/react';
import ELK, { type ElkNode } from 'elkjs/lib/elk.bundled.js';
import { flatPlaces, joinRepos, repoParts, repoRoot, type BoxPlan, type Place, type RepoBox } from './repos.js';
import { commentKey, noteKey, notesHeight, rowMiddles, stripHeight, type CommentMap, type Folded, type NoteMap } from './notes.js';
import { columnsOf } from './columns.js';
import { CODE_CARD_WIDTH, codeHeight, removedKey, widthWith, type CodeMap } from './codeView.js';

export const CARD_WIDTH = 296;
/** A table's columns under its row: one line each, a few until opened, and a line to open the rest. */
export const COLUMN_HEIGHT = 18;
export const FEW_COLUMNS = 10;
export const columnsShown = (card: FileCard, open: boolean): number => Math.min(card.columns?.length ?? 0, open ? Infinity : FEW_COLUMNS);
const columnsHeight = (card: FileCard, open: boolean): number => {
  const all = card.columns?.length ?? 0;
  if (!all) return 0;
  return (columnsShown(card, open) + ((card.columnCount ?? all) > FEW_COLUMNS ? 1 : 0)) * COLUMN_HEIGHT + 6;
};
export const HEAD_HEIGHT = 46;
export const ROW_HEIGHT = 26;
const FOOT_HEIGHT = 30;
const PADDING = 6;
export const MORE = 'more';

export interface FileCardData extends Record<string, unknown> {
  card: FileCard;
  open: boolean;
  /** Connection points with a line on them; the others would only be noise. */
  ends: Set<string>;
  /** Rows on the hovered way; null when nothing is hovered. */
  lit: Set<string> | null;
  onHover: (rowId: string | null) => void;
  onPick: (rowId: string) => void;
  onCenter: (nodeId: string) => void;
  onOpenEditor: (file: string, line?: number) => void;
  onToggleRows: (file: string) => void;
  onFurther: (side: 'up' | 'down', file: string) => void;
  /** Notes on this card's file and rows. */
  notes: NoteMap;
  /** The comments in the source, shown when the person wants them. */
  comments: CommentMap;
  /** Comments and notes folded to two lines; the others show all their text. */
  folded: Folded;
  onToggleFold: (key: string) => void;
  /** Opens the note editor for a node, beside the place that was clicked. */
  onEditNote: (id: string, label: string, at: { x: number; y: number }) => void;
  /** Code opened under rows. */
  code: CodeMap;
  onToggleCode: (id: string) => void;
  /** How the code differs from main, while that is asked for. */
  changes: MainChanges | null;
  onToggleDiff: (id: string) => void;
  onToggleRemoved: (file: string, name: string) => void;
}
export type CardNode = Node<FileCardData>;

const elk = new ELK();
const METHOD = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|ANY) /;

export const LAYER_COLOR: Record<string, string> = {
  처리: '#0284c7', 화면: '#0284c7', 서비스: '#7c3aed', 유스케이스: '#7c3aed', 상태: '#7c3aed', 훅: '#7c3aed', 모델: '#d97706', 저장소: '#d97706',
  형식: '#64748b', 작업: '#db2777', 'API 호출': '#059669', '화면 조각': '#0891b2', 'DB 테이블': '#b45309'
};
export const layerColor = (layer: string | null): string => (layer && LAYER_COLOR[layer]) || '#94a3b8';

/** The class most rows belong to goes to the top of the card, so the rows have room for the method. */
export function ownerOf(card: FileCard): string | null {
  const rows = [...card.rows, ...card.more];
  const tally = new Map<string, number>();
  for (const row of rows) if (row.owner) tally.set(row.owner, (tally.get(row.owner) ?? 0) + 1);
  return [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** The end of an address says what it is about, so a long one loses its beginning. */
export function rowText(row: CardRow, shared: string | null = null): { method: string | null; text: string; full: string } {
  const name = (row.owner && row.owner !== shared && !row.addresses.length ? `${row.owner}.` : '') + row.label.replace(/^\./, '');
  const address = row.addresses[0];
  if (!address) return { method: null, text: name, full: `${row.owner ? `${row.owner}.` : ''}${row.label.replace(/^\./, '')}` };
  const method = METHOD.exec(address)?.[1] ?? null;
  const path = method ? address.slice(method.length + 1) : address;
  const parts = path.split('/').filter(Boolean);
  let kept = parts.length;
  while (kept > 1 && parts.slice(-kept).join('/').length > 30) kept -= 1;
  return { method, text: kept < parts.length ? `…/${parts.slice(-kept).join('/')}` : path, full: `${row.addresses.join('\n')}\n${row.owner ? `${row.owner}.` : ''}${row.label.replace(/^\./, '')}` };
}

export const rowsOf = (card: FileCard, open: boolean): CardRow[] => (open ? [...card.rows, ...card.more] : card.rows);
/** The card's own file node, when it has one apart from its rows: a note on it sits under the card's head. */
export const fileNodeOf = (card: FileCard): string | null => ([...card.rows, ...card.more].some((row) => row.id === card.id) ? null : card.id);
/** The rows drawn and the folded rest, as connection points. */
export const pointsOf = (card: FileCard, open: boolean): string[] => [...rowsOf(card, open).map((row) => row.id), ...(card.more.length ? [MORE] : [])];
/** A comment and a note each take a strip under the head or row they are on, as tall as their text on a card `width` wide unless folded. */
const stripsOf = (notes: NoteMap, comments: CommentMap, folded: Folded, width: number) => (id: string | null): number =>
  id ? (comments[id] ? stripHeight(comments[id], width, folded.has(commentKey(id))) : 0) + (notes[id] ? stripHeight(notes[id].text, width, folded.has(noteKey(id))) : 0) : 0;
const NONE: Folded = new Set();
/** The middle of each connection point from the top of the card, the strips under rows included. */
export const middlesOf = (card: FileCard, open: boolean, notes: NoteMap, comments: CommentMap = {}, code: CodeMap = {}, changes: MainChanges | null = null, folded: Folded = NONE): Map<string, number> => {
  const ids = pointsOf(card, open);
  const strips = stripsOf(notes, comments, folded, widthOf(card, open, code, changes));
  const middles = rowMiddles(ids, strips(fileNodeOf(card)), strips, HEAD_HEIGHT, ROW_HEIGHT, (id) => codeHeight(code[id]));
  return new Map(ids.map((id, i) => [id, middles[i]]));
};
/** Code main has in this card's file that the file no longer has: a row each at the bottom of the card, under the other rows. */
export const removedOf = (card: FileCard, changes: MainChanges | null): RemovedCode[] => changes?.files[card.file]?.removed ?? [];
export const removedHeight = (card: FileCard, changes: MainChanges | null, code: CodeMap): number =>
  removedOf(card, changes).reduce((sum, gone) => sum + ROW_HEIGHT + codeHeight(code[removedKey(card.file, gone.name)]), 0);
export const heightOf = (card: FileCard, open: boolean, notes: NoteMap, comments: CommentMap, code: CodeMap = {}, changes: MainChanges | null = null, folded: Folded = NONE): number => {
  const strips = stripsOf(notes, comments, folded, widthOf(card, open, code, changes));
  return HEAD_HEIGHT + (card.rows.length + (open ? card.more.length : 0)) * ROW_HEIGHT + (card.more.length ? ROW_HEIGHT : 0) + (card.further ? FOOT_HEIGHT : 0) + PADDING +
    notesHeight(pointsOf(card, open), strips(fileNodeOf(card)), strips) + rowsOf(card, open).reduce((sum, row) => sum + codeHeight(code[row.id]), 0) + columnsHeight(card, open) + removedHeight(card, changes, code);
};
/** Where the removed code starts, from the top of its card. */
export const removedTop = (card: FileCard, open: boolean, notes: NoteMap, comments: CommentMap, code: CodeMap, changes: MainChanges | null, folded: Folded = NONE): number =>
  heightOf(card, open, notes, comments, code, changes, folded) - removedHeight(card, changes, code) - columnsHeight(card, open) - (card.further ? FOOT_HEIGHT : 0) - PADDING;
/** Where a table's columns start, from the top of its card: under its rows and what hangs under them. */
export const columnsTop = (card: FileCard, open: boolean, notes: NoteMap, comments: CommentMap, code: CodeMap = {}, changes: MainChanges | null = null, folded: Folded = NONE): number =>
  heightOf(card, open, notes, comments, code, changes, folded) - columnsHeight(card, open) - (card.further ? FOOT_HEIGHT : 0) - PADDING;
/** A card is wider while code is open in it. */
export const widthOf = (card: FileCard, open: boolean, code: CodeMap = {}, changes: MainChanges | null = null): number =>
  removedOf(card, changes).some((gone) => code[removedKey(card.file, gone.name)]) ? CODE_CARD_WIDTH : widthWith(rowsOf(card, open), code, CARD_WIDTH);

/** Everything that leads to a row and everything it leads to, through the code beside it as well. */
export function wayThrough(result: CardsResult, id: string): Set<string> {
  const found = new Set([id]);
  for (const [from, to] of [['from', 'to'], ['to', 'from']] as const) {
    const queue = [id];
    const seen = new Set(queue);
    while (queue.length) {
      const here = queue.pop()!;
      for (const link of [...result.links, ...result.inner]) {
        if (link[from] !== here || seen.has(link[to])) continue;
        seen.add(link[to]);
        found.add(link[to]);
        queue.push(link[to]);
      }
    }
  }
  return found;
}

/** From one project to another: a call to an address the other one answers. */
export const API_COLOR = '#0d9488';
/** A foreign key from one table to another. */
export const KEY_COLOR = '#b45309';

/** What a line ends at: the row itself, or the folded rest of its card. */
function handles(result: CardsResult, opened: Set<string>): Map<string, string> {
  const map = new Map<string, string>();
  for (const card of result.cards) {
    for (const row of card.rows) map.set(row.id, row.id);
    for (const row of card.more) map.set(row.id, opened.has(card.file) ? row.id : MORE);
  }
  return map;
}

export function edgesOf(result: CardsResult, opened: Set<string>, lit: Set<string> | null): Edge[] {
  const handle = handles(result, opened);
  const edges = new Map<string, Edge & { on: boolean }>();
  for (const link of result.links) {
    const source = handle.get(link.from) ?? MORE;
    const target = handle.get(link.to) ?? MORE;
    const id = `${link.fromFile}|${source}>${link.toFile}|${target}`;
    const on = !lit || (lit.has(link.from) && lit.has(link.to));
    const known = edges.get(id);
    if (known && (known.on || !on)) continue;
    const key = link.relation === 'references';
    const color = lit && on ? 'var(--gs-accent)' : link.relation === 'calls_api' ? API_COLOR : key ? KEY_COLOR : link.inferred ? 'var(--gs-inferred)' : 'var(--gs-muted)';
    edges.set(id, {
      id, on, source: link.fromFile, target: link.toFile, sourceHandle: `out:${source}`, targetHandle: `in:${target}`,
      zIndex: lit && on ? 2 : 0,
      // The value of MarkerType.ArrowClosed: the package is not loaded for it, so this runs outside the window too.
      markerEnd: { type: 'arrowclosed' as MarkerType, color, width: 14, height: 14 },
      style: { stroke: color, strokeWidth: (lit && on) || link.relation === 'calls_api' ? 2.2 : 1.4, opacity: on ? (lit ? 1 : 0.75) : 0.12, strokeDasharray: key ? '2 3' : link.inferred && link.relation !== 'calls_api' ? '5 4' : undefined }
    });
  }
  for (const link of result.inner) {
    const source = handle.get(link.from);
    const target = handle.get(link.to);
    const file = result.cards.find((card) => [...card.rows, ...card.more].some((row) => row.id === link.from))?.file;
    if (!source || !target || source === target || source === MORE || target === MORE || !file) continue;
    const id = `${file}|${source}~${target}`;
    const on = !lit || (lit.has(link.from) && lit.has(link.to));
    edges.set(id, {
      id, on, type: 'beside', source: file, target: file, sourceHandle: `out:${source}`, targetHandle: `beside:${target}`, zIndex: 3,
      style: { stroke: lit && on ? 'var(--gs-accent)' : 'var(--gs-muted)', strokeWidth: 1.4, opacity: on ? 0.9 : 0.12 }
    });
  }
  return [...edges.values()];
}

/** With a box plan (a merged graph, or boundaries asked for), the cards of each box are kept together in it. */
export async function layoutCards(result: CardsResult, opened: Set<string>, plan: BoxPlan | null = null, notes: NoteMap = {}, comments: CommentMap = {}, byLayer = false, code: CodeMap = {}, changes: MainChanges | null = null, folded: Folded = NONE): Promise<{ places: Map<string, Place>; boxes: RepoBox[] }> {
  const handle = handles(result, opened);
  // Columns are only kept when there is something to keep apart: tables, or layers asked for.
  const columns = byLayer || result.cards.some((card) => card.tables);
  const column = columns ? columnsOf(result.cards, result.links, byLayer) : null;
  const port = (side: string, file: string, id: string) => `${side}|${file}|${id}`;
  const graph: ElkNode = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.layered.spacing.nodeNodeBetweenLayers': '110',
      'elk.spacing.nodeNode': '26',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.layered.crossingMinimization.thoroughness': '20',
      ...(columns && { 'elk.partitioning.activate': 'true' })
    },
    children: result.cards.map((card) => {
      const open = opened.has(card.file);
      const middles = middlesOf(card, open, notes, comments, code, changes, folded);
      const width = widthOf(card, open, code, changes);
      return {
        id: card.file,
        width,
        height: heightOf(card, open, notes, comments, code, changes, folded),
        layoutOptions: { 'elk.portConstraints': 'FIXED_POS', ...(column && { 'elk.partitioning.partition': String(column.get(card.file)) }) },
        ports: [...middles].flatMap(([id, y]) => {
          return [
            { id: port('in', card.file, id), x: 0, y, width: 0, height: 0, layoutOptions: { 'elk.port.side': 'WEST' } },
            { id: port('out', card.file, id), x: width, y, width: 0, height: 0, layoutOptions: { 'elk.port.side': 'EAST' } }
          ];
        })
      };
    }),
    edges: result.links.map((link, i) => ({
      id: `l${i}`,
      sources: [port('out', link.fromFile, handle.get(link.from) ?? MORE)],
      targets: [port('in', link.toFile, handle.get(link.to) ?? MORE)]
    }))
  };
  // Several repositories: each laid out in its own box, then the boxes, callers of an API on the left.
  const parts = plan ? repoParts(graph.children ?? [], result.links.map((link, i) => ({ ...graph.edges![i], sources: graph.edges![i].sources!, targets: graph.edges![i].targets!, fromFile: link.fromFile, toFile: link.toFile })), graph.layoutOptions ?? {}, plan.keyOf) : null;
  if (!parts) return { places: flatPlaces((await elk.layout(graph)) as Parameters<typeof flatPlaces>[0]), boxes: [] };
  const laid = await Promise.all(parts.map(async ({ repo, graph: part }) => {
    const placedPart = await elk.layout({ ...part, edges: part.edges.map(({ id, sources, targets }) => ({ id, sources, targets })) } as ElkNode);
    return { repo, laid: placedPart as Parameters<typeof joinRepos>[0][number]['laid'] };
  }));
  const root = await elk.layout(repoRoot(laid, result.links, { ...graph.layoutOptions, 'elk.spacing.nodeNode': '40' }, plan!.keyOf, plan!.roles) as ElkNode);
  return joinRepos(laid, root as Parameters<typeof joinRepos>[1]);
}
