// Which domain, screen or page runs code of which other one, and where. Pure, like the engine.
// An address leading to its view is left out: that says where a project mounts it, not who needs it.
const CALLS = new Set(['calls','indirect_call','calls_api','depends_on','enqueues','schedules','triggers','sends_signal','queries','dispatches_to']);
const TEST = /(^|\/)(tests?|__tests__|spec|androidTest)\/|[._-](test|spec)\.|(^|\/)test_/i;
const INSIDE = new Set(['contains','method','defines']);
const MAX_TARGETS = 60, MAX_CALLERS = 20, MAX_AROUND = 500, MAX_IMPACT = 1500, MAX_HOPS = 6;
const number = line => Number(/\d+/.exec(line)?.[0]) || null;

const isAddress = n => n.id.startsWith('endpoint:') || n.id.includes('::endpoint:');
const symbolOf = incoming => n => ({id:n.id, label:n.label, owner:incoming[n.index].find(l => l.relation === 'method')?.from.label ?? null, file:n.file || null, line:number(n.line)});

export function createCalls({links, incoming}) {
  const symbol = symbolOf(incoming);
  /** `unitOf(file)` names the unit a file belongs to. Answers what `id` calls and what calls it, unit by unit. */
  return function callsOf(id, unitOf) {
    const sides = {uses:new Map(), usedBy:new Map()};
    for (const link of links) {
      if (!CALLS.has(link.relation)) continue;
      const from = unitOf(link.from.file), to = unitOf(link.to.file);
      if (!from || !to || from === to || (from !== id && to !== id) || TEST.test(link.from.file) || TEST.test(link.to.file)) continue;
      const side = from === id ? sides.uses : sides.usedBy, other = from === id ? to : from;
      if (!side.has(other)) side.set(other, {count:0, guessed:0, targets:new Map()});
      const pair = side.get(other);
      pair.count++; if (link.inferred) pair.guessed++;
      if (!pair.targets.has(link.to)) pair.targets.set(link.to, []);
      pair.targets.get(link.to).push(link);
    }
    const spell = side => [...side].sort((a, b) => b[1].count - a[1].count).map(([unit, {count, guessed, targets}]) => ({
      unit, count, guessed, targetCount:targets.size,
      targets:[...targets].sort((a, b) => b[1].length - a[1].length || a[0].index - b[0].index).slice(0, MAX_TARGETS).map(([target, list]) => ({
        ...symbol(target), count:list.length,
        callers:list.slice(0, MAX_CALLERS).map(link => ({...symbol(link.from), at:{file:link.file || link.from.file, line:number(link.line) ?? number(link.from.line)}, relation:link.relation, inferred:link.inferred}))
      }))
    }));
    return {uses:spell(sides.uses), usedBy:spell(sides.usedBy)};
  };
}

/** One piece of code: what calls it, what it calls, and everything that could notice a change to it. */
export function createAround({byId, outgoing, incoming}) {
  const symbol = symbolOf(incoming), counts = link => CALLS.has(link.relation) || link.relation === 'routes_to';
  // `/orders` and `/v14/orders` in one file are one address; the longer one says it all.
  const once = list => list.filter(n => !isAddress(n) || !list.some(other => {
    const [method, path = ''] = n.label.split(' '), [same, longer = ''] = other.label.split(' ');
    return other !== n && isAddress(other) && same === method && other.file === n.file && longer.length > path.length && longer.endsWith(path);
  }));

  return function around(id) {
    const start = byId.get(id);
    if (!start) return null;
    // A class or a file is called through what is inside it.
    const parts = new Set([start]);
    for (let level = 0, inside = [start]; level < 2; level++) {
      inside = inside.flatMap(n => outgoing[n.index].filter(l => INSIDE.has(l.relation) && !parts.has(l.to)).map(l => { parts.add(l.to); return l.to; }));
    }
    const ownTest = TEST.test(start.file);
    const side = (edges, end) => {
      const found = new Map();
      for (const part of parts) for (const link of edges[part.index]) {
        const peer = link[end];
        if (!counts(link) || parts.has(peer)) continue;
        if (!ownTest && TEST.test(peer.file)) continue;
        const known = found.get(peer);
        if (known) { known.times++; known.inferred &&= link.inferred; continue; }
        found.set(peer, {...symbol(peer), at:{file:link.file || link.from.file, line:number(link.line) ?? number(link.from.line)}, relation:link.relation, inferred:link.inferred, times:1, through:part === start ? null : part.label});
      }
      const kept = new Set(once([...found.keys()])), list = [...found].filter(([n]) => kept.has(n)).map(([, row]) => row);
      return {items:list.slice(0, MAX_AROUND), total:list.length};
    };

    const reached = new Map(), seen = new Set(parts);
    let frontier = [...parts].map(n => [n, false]), cut = false;
    for (let hop = 1; hop <= MAX_HOPS && frontier.length && !cut; hop++) {
      const next = [];
      for (const [n, guessed] of frontier) for (const link of incoming[n.index]) {
        const peer = link.from;
        if (!counts(link) || seen.has(peer)) continue;
        seen.add(peer);
        if (!ownTest && TEST.test(peer.file)) continue;
        if (reached.size >= MAX_IMPACT) { cut = true; continue; }
        const inferred = guessed || link.inferred;
        reached.set(peer, {hop, inferred}); next.push([peer, inferred]);
      }
      frontier = next;
    }
    const kept = once([...reached.keys()].filter(isAddress)), rows = list => list.map(n => ({...symbol(n), ...reached.get(n)}));
    return {
      node:symbol(start), callers:side(incoming, 'from'), callees:side(outgoing, 'to'),
      impact:{addresses:rows(kept), items:rows([...reached.keys()].filter(n => !isAddress(n))), cut:cut || frontier.length > 0}
    };
  };
}
