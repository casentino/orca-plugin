// Lines that go around the cards instead of under them: each one found on a grid of the free lanes between cards,
// in straight runs with as few bends as it can, then spread apart where several share a lane.

export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; width: number; height: number };
/** A line from the right side of one card to the left side of another. */
export type Wire = { id: string; from: Point; to: Point };

/** How far a line keeps from a card; where there is no room for that, closer. */
export const CLEARANCE = 18;
const TIGHT = 6;
/** A bend costs as much as this much more length: fewer bends read better than a slightly shorter line. */
const BEND = 70;
/** Lines sharing a lane stand this far apart, closer when many share it. */
const SPREAD = 6;
/** What a unit of run along a row shared with other lines costs more. */
const SHARED = 0.6;
/** How near a spread line may come to a card. */
const KEEP = 6;

const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];

/** A small binary heap of [cost, state]. */
class Heap {
  private items: Array<[number, number]> = [];
  get size() {
    return this.items.length;
  }
  push(cost: number, state: number) {
    const items = this.items;
    items.push([cost, state]);
    for (let i = items.length - 1; i > 0; ) {
      const up = (i - 1) >> 1;
      if (items[up][0] <= items[i][0]) break;
      [items[up], items[i]] = [items[i], items[up]];
      i = up;
    }
  }
  pop(): [number, number] {
    const items = this.items;
    const top = items[0];
    const last = items.pop()!;
    if (items.length) {
      items[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1;
        const r = l + 1;
        let low = i;
        if (l < items.length && items[l][0] < items[low][0]) low = l;
        if (r < items.length && items[r][0] < items[low][0]) low = r;
        if (low === i) break;
        [items[low], items[i]] = [items[i], items[low]];
        i = low;
      }
    }
    return top;
  }
}

const sorted = (values: number[]) => [...new Set(values.map((v) => Math.round(v)))].sort((a, b) => a - b);
/** The first index whose value is at least `v`. */
function lowest(list: number[], v: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The lanes: every edge of every card kept clear of, and every line's own height. */
function gridOf(rects: Rect[], wires: Wire[], clearance: number) {
  const boxes = rects.map((r) => ({ left: r.x - clearance, top: r.y - clearance, right: r.x + r.width + clearance, bottom: r.y + r.height + clearance }));
  const xs = sorted([...boxes.flatMap((b) => [b.left, b.right]), ...wires.flatMap((w) => [w.from.x + clearance, w.to.x - clearance])]);
  const ys = sorted([...boxes.flatMap((b) => [b.top, b.bottom]), ...wires.flatMap((w) => [w.from.y, w.to.y])]);
  const W = xs.length;
  const H = ys.length;
  // Blocked: a point inside a card, and a step between two lanes that crosses one.
  const point = new Uint8Array(W * H);
  const across = new Uint8Array(W * H); // from (i, j) to (i + 1, j)
  const down = new Uint8Array(W * H); // from (i, j) to (i, j + 1)
  for (const b of boxes) {
    const i0 = lowest(xs, b.left);
    const i1 = lowest(xs, b.right);
    const j0 = lowest(ys, b.top);
    const j1 = lowest(ys, b.bottom);
    for (let j = j0; j < H && ys[j] <= b.bottom; j++) {
      const insideY = ys[j] > b.top && ys[j] < b.bottom;
      for (let i = i0; i < W && xs[i] <= b.right; i++) {
        const insideX = xs[i] > b.left && xs[i] < b.right;
        if (insideX && insideY) point[j * W + i] = 1;
        if (insideY && i < i1) across[j * W + i] = 1;
        if (insideX && j < j1) down[j * W + i] = 1;
      }
    }
  }
  return { xs, ys, W, H, point, across, down };
}

type Grid = ReturnType<typeof gridOf>;

/** The best way from one lane point to another, leaving rightwards, or null when there is none.
 * A run along the row it leaves from costs `leave` more for each unit, one along the row it ends on `meet` more:
 * so lines from one row part soon after leaving it, and lines to one row join only just before it. */
function search(grid: Grid, from: number, to: number, leave = 0, meet = 0): number[] | null {
  const { xs, ys, W, H, point, across, down } = grid;
  const size = W * H * 4;
  const cost = new Float64Array(size).fill(Infinity);
  const back = new Int32Array(size).fill(-1);
  const heap = new Heap();
  const tx = xs[to % W];
  const ty = ys[Math.floor(to / W)];
  const fromRow = Math.floor(from / W);
  const toRow = Math.floor(to / W);
  const guess = (p: number) => Math.abs(xs[p % W] - tx) + Math.abs(ys[Math.floor(p / W)] - ty);
  cost[from * 4] = 0;
  heap.push(guess(from), from * 4);
  while (heap.size) {
    const [, state] = heap.pop();
    const p = state >> 2;
    const dir = state & 3;
    if (p === to) {
      const path: number[] = [];
      for (let s = state; s >= 0; s = back[s]) path.push(s >> 2);
      return path.reverse();
    }
    const i = p % W;
    const j = Math.floor(p / W);
    for (let d = 0; d < 4; d++) {
      if ((d + 2) % 4 === dir) continue;
      const ni = i + DX[d];
      const nj = j + DY[d];
      if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
      const q = nj * W + ni;
      if (point[q] && q !== to) continue;
      if (d === 0 && across[j * W + i]) continue;
      if (d === 2 && across[nj * W + ni]) continue;
      if (d === 1 && down[j * W + i]) continue;
      if (d === 3 && down[nj * W + ni]) continue;
      const run = Math.abs(xs[ni] - xs[i]);
      const along = run && j === fromRow ? leave * run : run && j === toRow ? meet * run : 0;
      // Arriving other than rightwards, it still has to turn into the card.
      const next = cost[state] + run + Math.abs(ys[nj] - ys[j]) + along + (d === dir ? 0 : BEND) + (q === to && d !== 0 ? BEND : 0);
      const s = q * 4 + d;
      if (next >= cost[s]) continue;
      cost[s] = next;
      back[s] = state;
      heap.push(next + guess(q), s);
    }
  }
  return null;
}

/** Only the corners of a line. */
function corners(points: Point[]): Point[] {
  const kept: Point[] = [];
  for (const p of points) {
    if (kept.length && kept[kept.length - 1].x === p.x && kept[kept.length - 1].y === p.y) continue;
    const a = kept[kept.length - 2];
    const b = kept[kept.length - 1];
    if (a && b && ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y))) kept[kept.length - 1] = p;
    else kept.push(p);
  }
  return kept;
}

/** Lines in one lane over the same stretch stand apart; the first and last runs stay on the card's row. */
function spread(routes: Array<{ route: Point[]; room: number }>, vertical: boolean) {
  const runs: Array<{ route: Point[]; at: number; lane: number; low: number; high: number; order: number; room: number }> = [];
  for (const { route, room } of routes) {
    // Not the first run or the last: they leave and meet a card's row.
    for (let k = 1; k <= route.length - 3; k++) {
      const a = route[k];
      const b = route[k + 1];
      if (vertical ? a.x !== b.x : a.y !== b.y) continue;
      const lane = vertical ? a.x : a.y;
      const [low, high] = vertical ? [Math.min(a.y, b.y), Math.max(a.y, b.y)] : [Math.min(a.x, b.x), Math.max(a.x, b.x)];
      runs.push({ route, at: k, lane, low, high, order: vertical ? a.y : a.x, room });
    }
  }
  const lanes = new Map<number, typeof runs>();
  for (const run of runs) (lanes.get(run.lane) ?? lanes.set(run.lane, []).get(run.lane)!).push(run);
  for (const lane of lanes.values()) {
    lane.sort((a, b) => a.low - b.low);
    // Runs that overlap one another, one group at a time.
    for (let g = 0; g < lane.length; ) {
      let end = lane[g].high;
      let h = g + 1;
      while (h < lane.length && lane[h].low < end) end = Math.max(end, lane[h++].high);
      const group = lane.slice(g, h).sort((a, b) => a.order - b.order);
      // As wide as the lane allows: a line found close to a card has little room to move.
      const room = Math.max(0, Math.min(...group.map((run) => run.room)) - KEEP);
      const step = group.length > 1 ? Math.min(SPREAD, (2 * room) / (group.length - 1)) : 0;
      group.forEach((run, n) => {
        const shift = (n - (group.length - 1) / 2) * step;
        const a = run.route[run.at];
        const b = run.route[run.at + 1];
        if (vertical) {
          a.x += shift;
          b.x += shift;
        } else {
          a.y += shift;
          b.y += shift;
        }
      });
      g = h;
    }
  }
}

/** The lines a grid kept `clearance` from the cards finds a way for, each as its corners. */
function routeOn(rects: Rect[], wires: Wire[], clearance: number, found: Map<string, { route: Point[]; room: number }>) {
  if (!wires.length) return;
  const grid = gridOf(rects, wires, clearance);
  const at = (p: Point) => lowest(grid.ys, Math.round(p.y)) * grid.W + lowest(grid.xs, Math.round(p.x));
  const key = (p: Point) => `${Math.round(p.x)},${Math.round(p.y)}`;
  const count = (list: string[]) => list.reduce((map, k) => map.set(k, (map.get(k) ?? 0) + 1), new Map<string, number>());
  const leaving = count(wires.map((w) => key(w.from)));
  const meeting = count(wires.map((w) => key(w.to)));
  for (const wire of wires) {
    const start = { x: Math.round(wire.from.x + clearance), y: Math.round(wire.from.y) };
    const end = { x: Math.round(wire.to.x - clearance), y: Math.round(wire.to.y) };
    const path = search(grid, at(start), at(end), leaving.get(key(wire.from))! > 1 ? SHARED : 0, meeting.get(key(wire.to))! > 1 ? SHARED : 0);
    if (!path) continue;
    const points = path.map((p) => ({ x: grid.xs[p % grid.W], y: grid.ys[Math.floor(p / grid.W)] }));
    found.set(wire.id, { route: corners([{ ...wire.from }, ...points, { ...wire.to }]), room: clearance });
  }
}

/** Each line's corners, around the cards. Where cards stand too close for the usual room, a line keeps closer to them;
 * where its own end is under another card, that card is no obstacle for it. A line with no way at all is left out. */
export function routeWires(rects: Rect[], wires: Wire[]): Map<string, Point[]> {
  const found = new Map<string, { route: Point[]; room: number }>();
  const left = () => wires.filter((wire) => !found.has(wire.id));
  routeOn(rects, wires, CLEARANCE, found);
  routeOn(rects, left(), TIGHT, found);
  for (const wire of left()) {
    const covers = (r: Rect, p: Point) => p.x > r.x - TIGHT && p.x < r.x + r.width + TIGHT && p.y > r.y - TIGHT && p.y < r.y + r.height + TIGHT;
    const ends = [{ x: wire.from.x + TIGHT, y: wire.from.y }, { x: wire.to.x - TIGHT, y: wire.to.y }];
    routeOn(rects.filter((r) => !ends.some((p) => covers(r, p))), [wire], TIGHT, found);
  }
  const routes = [...found.values()];
  spread(routes, true);
  spread(routes, false);
  return new Map([...found].map(([id, { route }]) => [id, route]));
}

/** A line through its corners, rounded at each. */
export function roundedPath(points: Point[], radius = 10): string {
  if (points.length < 2) return '';
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let k = 1; k < points.length - 1; k++) {
    const a = points[k - 1];
    const b = points[k];
    const c = points[k + 1];
    const before = Math.hypot(b.x - a.x, b.y - a.y);
    const after = Math.hypot(c.x - b.x, c.y - b.y);
    const r = Math.min(radius, before / 2, after / 2);
    if (!r) {
      d += ` L ${b.x} ${b.y}`;
      continue;
    }
    const round = (v: number) => Math.round(v * 100) / 100;
    d += ` L ${round(b.x - ((b.x - a.x) / before) * r)} ${round(b.y - ((b.y - a.y) / before) * r)} Q ${b.x} ${b.y} ${round(b.x + ((c.x - b.x) / after) * r)} ${round(b.y + ((c.y - b.y) / after) * r)}`;
  }
  const last = points[points.length - 1];
  return `${d} L ${last.x} ${last.y}`;
}
