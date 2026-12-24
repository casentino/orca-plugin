// Cards and repository boxes moved by hand: how far each is from where the layout put it.
import { BOX_SIDE, BOX_TOP, repoOf, type KeyOf, type RepoBox } from './repos.js';

type At = { x: number; y: number };
export type Moves = Record<string, At>;
/** A repository box's node id. */
export const BOX_NODE = 'repo:';

const by = (at: At, move?: At): At => (move ? { x: at.x + move.x, y: at.y + move.y } : at);

/** Moves after a node is dragged from where it is shown, `from`, to `to`: a card goes alone, a box with every card in it. */
export function dragTo(moves: Moves, id: string, from: At, to: At, files: string[], keyOf: KeyOf = repoOf): Moves {
  const dx = Math.round(to.x - from.x);
  const dy = Math.round(to.y - from.y);
  if (!dx && !dy) return moves;
  const next = { ...moves };
  const shift = (key: string) => {
    next[key] = by({ x: dx, y: dy }, next[key]);
  };
  shift(id);
  if (id.startsWith(BOX_NODE)) for (const file of files) if (keyOf(file) === id.slice(BOX_NODE.length)) shift(file);
  return next;
}

/** Where a card is shown. */
export const movedTo = (at: At, moves: Moves, id: string): At => by(at, moves[id]);

/** A box where it is shown: moved as it was dragged, and grown to hold its cards wherever they were taken. */
export function boxAround(box: RepoBox, moves: Moves, cards: Array<{ id: string; x: number; y: number; width: number; height: number }>, keyOf: KeyOf = repoOf): RepoBox {
  const at = by(box, moves[BOX_NODE + box.repo]);
  let left = at.x, top = at.y, right = at.x + box.width, bottom = at.y + box.height;
  for (const card of cards) {
    if (keyOf(card.id) !== box.repo) continue;
    left = Math.min(left, card.x - BOX_SIDE);
    top = Math.min(top, card.y - BOX_TOP);
    right = Math.max(right, card.x + card.width + BOX_SIDE);
    bottom = Math.max(bottom, card.y + card.height + BOX_SIDE);
  }
  return { ...box, x: left, y: top, width: right - left, height: bottom - top };
}

/** Moves as a saved view holds them, kept only where each is a place: anything else is left out. */
export function cleanMoves(saved: unknown): Moves {
  if (!saved || typeof saved !== 'object') return {};
  const moves: Moves = {};
  for (const [id, at] of Object.entries(saved as Record<string, unknown>).slice(0, 2000)) {
    const { x, y } = (at ?? {}) as { x?: unknown; y?: unknown };
    if (typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y) && (x || y)) moves[id] = { x: Math.round(x), y: Math.round(y) };
  }
  return moves;
}
