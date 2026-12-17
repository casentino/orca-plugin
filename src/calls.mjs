// Which domain, screen or page runs code of which other one, and where. Pure, like the engine.
// An address leading to its view is left out: that says where a project mounts it, not who needs it.
const CALLS = new Set(['calls','indirect_call','calls_api','depends_on','enqueues','schedules','triggers','sends_signal','queries','dispatches_to']);
const TEST = /(^|\/)(tests?|__tests__|spec|androidTest)\/|[._-](test|spec)\.|(^|\/)test_/i;
const MAX_TARGETS = 60, MAX_CALLERS = 20;
const number = line => Number(/\d+/.exec(line)?.[0]) || null;

export function createCalls({links, incoming}) {
  const symbol = n => ({id:n.id, label:n.label, owner:incoming[n.index].find(l => l.relation === 'method')?.from.label ?? null, file:n.file || null, line:number(n.line)});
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
