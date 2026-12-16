// Deterministic map layout. Communities are placed as discs by a small force simulation, then
// symbols are arranged inside their disc. No randomness, so a reload never moves the map.
const TURN = Math.PI * (3 - Math.sqrt(5));

function placeCommunities(groups, crossLinks) {
  const discs = groups.map((members, i) => {
    const distance = 220 * Math.sqrt(i);
    return {x:Math.cos(i * TURN) * distance, y:Math.sin(i * TURN) * distance, r:34 + 22 * Math.sqrt(members.length)};
  });
  const count = discs.length;
  // Pairwise forces are quadratic; past this size the size-ordered spiral is kept.
  if (count < 2 || count > 700) return discs;
  // Scaled to the discs, so the gaps stay in proportion whatever the community sizes.
  const ideal = discs.reduce((sum, disc) => sum + disc.r, 0) / count * 1.1;
  for (let round = 0; round < 140; round++) {
    const limit = ideal * (0.4 * (1 - round / 140) + 0.01);
    const push = discs.map(() => [0, 0]);
    for (let a = 0; a < count; a++) for (let b = a + 1; b < count; b++) {
      const dx = discs[a].x - discs[b].x || 0.01, dy = discs[a].y - discs[b].y || 0.01;
      const force = ideal * ideal / (dx * dx + dy * dy);
      push[a][0] += dx * force; push[a][1] += dy * force;
      push[b][0] -= dx * force; push[b][1] -= dy * force;
    }
    for (const [a, b, weight] of crossLinks) {
      const dx = discs[b].x - discs[a].x, dy = discs[b].y - discs[a].y;
      const force = Math.log1p(weight) * Math.hypot(dx, dy) / ideal * 0.12;
      push[a][0] += dx * force; push[a][1] += dy * force;
      push[b][0] -= dx * force; push[b][1] -= dy * force;
    }
    discs.forEach((disc, i) => {
      const x = push[i][0] - disc.x * 0.6, y = push[i][1] - disc.y * 0.6;
      const scale = Math.min(1, limit / (Math.hypot(x, y) || 1));
      disc.x += x * scale; disc.y += y * scale;
    });
  }
  for (let round = 0; round < 80; round++) {
    let moved = false;
    for (let a = 0; a < count; a++) for (let b = a + 1; b < count; b++) {
      const dx = discs[b].x - discs[a].x || 0.01, dy = discs[b].y - discs[a].y || 0.01;
      const distance = Math.hypot(dx, dy), overlap = discs[a].r + discs[b].r + 18 - distance;
      if (overlap <= 0) continue;
      moved = true;
      const x = dx / distance * overlap / 2, y = dy / distance * overlap / 2;
      discs[a].x -= x; discs[a].y -= y; discs[b].x += x; discs[b].y += y;
    }
    if (!moved) break;
  }
  return discs;
}

/** groups: arrays of node indexes, most connected first. links: [sourceIndex, targetIndex]. */
export function layout(nodeCount, groups, links) {
  const xs = new Float64Array(nodeCount), ys = new Float64Array(nodeCount), owner = new Int32Array(nodeCount);
  groups.forEach((members, g) => { for (const i of members) owner[i] = g; });
  const weights = new Map(), inner = [];
  for (const [source, target] of links) {
    const a = Math.min(owner[source], owner[target]), b = Math.max(owner[source], owner[target]);
    if (a === b) { if (source !== target) inner.push([source, target]); continue; }
    const key = a * groups.length + b;
    weights.set(key, (weights.get(key) ?? 0) + 1);
  }
  const discs = placeCommunities(groups, [...weights].map(([key, w]) => [Math.floor(key / groups.length), key % groups.length, w]));
  groups.forEach((members, g) => members.forEach((i, rank) => {
    const distance = 24 * Math.sqrt(rank);
    xs[i] = discs[g].x + Math.cos(rank * TURN) * distance;
    ys[i] = discs[g].y + Math.sin(rank * TURN) * distance;
  }));
  // Pull linked symbols together while a grid keeps neighbours from sitting on each other.
  if (nodeCount <= 5000) for (let round = 0; round < 40; round++) {
    const heat = 0.16 * (1 - round / 40);
    for (const [a, b] of inner) {
      const x = xs[b] - xs[a], y = ys[b] - ys[a], length = Math.hypot(x, y);
      if (length < 60) continue;
      const scale = Math.min(5, (length - 60) * heat * 0.3) / length;
      xs[a] += x * scale; ys[a] += y * scale; xs[b] -= x * scale; ys[b] -= y * scale;
    }
    const cell = 34, grid = new Map();
    for (let i = 0; i < nodeCount; i++) {
      const key = Math.floor(xs[i] / cell) + ':' + Math.floor(ys[i] / cell);
      if (grid.has(key)) grid.get(key).push(i); else grid.set(key, [i]);
    }
    for (let i = 0; i < nodeCount; i++) {
      const cx = Math.floor(xs[i] / cell), cy = Math.floor(ys[i] / cell);
      for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++) {
        for (const j of grid.get(gx + ':' + gy) ?? []) {
          if (j <= i) continue;
          const dx = xs[j] - xs[i] || 0.01 * (j - i), dy = ys[j] - ys[i] || 0.01;
          const distance = Math.hypot(dx, dy);
          if (distance >= cell) continue;
          const shift = (cell - distance) / distance / 2 * 0.6;
          xs[i] -= dx * shift; ys[i] -= dy * shift; xs[j] += dx * shift; ys[j] += dy * shift;
        }
      }
    }
  }
  const round = value => Math.round(value * 10) / 10;
  return {x:Array.from(xs, round), y:Array.from(ys, round)};
}
