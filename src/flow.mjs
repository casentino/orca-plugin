// One piece of code and what it runs, in the order it is written, as a tree. Pure, like the engine.
export const RUNS = new Set(['routes_to','calls','indirect_call','calls_api','depends_on','enqueues','schedules','triggers','sends_signal','queries','stored_in','dispatches_to']);
export const INSIDE = new Set(['contains','method','defines']);
// What these point to is run as a whole, so a class shows its methods.
const WHOLE = new Set(['routes_to','depends_on','enqueues','schedules','triggers']);
// Code that helps everywhere and says little about this one flow.
const HELPER_FOLDER = /(^|\/)(core|commons?|utils?|shared|libs?|helpers?|extensions?|config|constants|exceptions?|errors?|di|designsystem|design-system|hds[\w-]*)\//i;
export const HELPER_FILE = /(^|\/)(exceptions?|errors?|constants?|enums?|utils?|helpers?|types?|[\w-]*\+?Extensions?)\.\w+$/i;
export const TEST = /(^|\/)(tests?|__tests__|spec|androidTest)\/|[._-](test|spec)\.|(^|\/)test_/i;
const EVERYWHERE = 25, MAX_NODES = 400, MAX_DEPTH = 10, MAX_CALLERS = 30;

const LAYERS = [
  [/(^|\/)(pages|app)\/.*\.(tsx|jsx|vue)$|(Page|Screen|ViewController|Activity|Fragment)\.\w+$|(^|\/)screens\/[^/]+\/index\./, '화면'],
  [/(^|\/)views?(\/|\.py$).*\.?py$|(^|\/)(routers?|routes|endpoints|controllers?)(\/|\.)/i, '처리'],
  [/(^|\/)(models?|entities)(\/|\.py$)/, '모델'],
  [/(^|\/)(apis?|network)(\/|\.)|(Api|Webservice)\.\w+$/, 'API 호출'],
  [/(^|\/)services?(\/|\.)|Service(Impl)?\.\w+$/i, '서비스'],
  [/usecase/i, '유스케이스'],
  [/repositor(y|ies)|Dao\.\w+$|(^|\/)dao\//i, '저장소'],
  [/serializers?(\/|\.)|schemas?(\/|\.)|\.schema\./, '형식'],
  [/(^|\/)tasks?(\/|\.)/, '작업'],
  [/viewmodel|view_model|Reactor\.\w+$/i, '상태'],
  [/(^|\/)(api-)?hooks?\/|(^|\/)use[A-Z]\w*\.\w+$/, '훅'],
  [/(^|\/)components?\//, '화면 조각']
];
export const isAddress = n => n.id.startsWith('endpoint:') || n.id.includes('::endpoint:');
export const isTable = n => n.fileType === 'table';
export const layerOf = n => isAddress(n) ? 'API 주소' : isTable(n) ? 'DB 테이블' : LAYERS.find(([pattern]) => pattern.test(n.file))?.[1] ?? null;
const number = line => Number(/\d+/.exec(line)?.[0]) || null;

export function createFlow({byId, outgoing, incoming}) {
  const owner = n => {
    const link = incoming[n.index].find(l => l.relation === 'method');
    return link ? link.from.label : null;
  };
  const inner = n => outgoing[n.index].filter(l => INSIDE.has(l.relation)).map(l => l.to);
  const spread = new Map();
  const callers = n => {
    if (!spread.has(n)) spread.set(n, new Set(incoming[n.index].filter(l => RUNS.has(l.relation) && !TEST.test(l.from.file)).map(l => l.from.file)).size);
    return spread.get(n);
  };
  const folder = file => file.slice(0, file.lastIndexOf('/'));
  function isHelper(n, from, relation) {
    if (relation === 'queries' || relation === 'stored_in' || relation === 'routes_to' || relation === 'calls_api') return false;
    if (!n.file || n.external) return true;
    if (n.file === from.file) return false;
    if (HELPER_FILE.test(n.file)) return true;
    const wide = HELPER_FOLDER.exec(n.file), here = HELPER_FOLDER.exec(from.file);
    // Inside the shared code itself, its own neighbours are the flow.
    if (wide) return !(here && folder(n.file) === folder(from.file));
    return callers(n) > EVERYWHERE && folder(n.file) !== folder(from.file);
  }
  // Of a class or file, what is called from outside: the rest shows up below the code that calls it.
  function entrances(n) {
    const named = new Map();
    for (const part of inner(n)) {
      if (!part.callable && !part.label.endsWith('()') && !inner(part).length) continue;
      const name = part.label.replace('()', '').toLowerCase();
      if (!named.has(name) || part.label.endsWith('()')) named.set(name, part);
    }
    const parts = [...named.values()], own = new Set(parts);
    const called = new Set(parts.flatMap(part => outgoing[part.index].filter(l => RUNS.has(l.relation) && own.has(l.to) && l.to !== part).map(l => l.to)));
    const first = parts.filter(part => !called.has(part));
    return first.length ? first : parts;
  }
  // `/orders` and `/v14/orders` for one view: the longer address says it all.
  const mountedTwice = (n, found) => layerOf(n) === 'API 주소' && [...found.keys()].some(other => {
    const [method, path = ''] = n.label.split(' '), [same, longer = ''] = other.label.split(' ');
    return other !== n && layerOf(other) === 'API 주소' && same === method && longer.length > path.length && longer.endsWith(path) && other.file === n.file;
  });
  function steps(n, up, whole) {
    const parts = [n];
    // A file or class does what the code in it does.
    if (whole) for (const level of [inner(n), inner(n).flatMap(inner)]) for (const part of level) if (!parts.includes(part)) parts.push(part);
    const found = new Map(), own = new Set(parts), from = whole && !up ? [n] : parts;
    if (whole && !up) for (const part of entrances(n)) found.set(part, {node:part, relation:'contains', at:number(part.line), file:n.file, inferred:false, times:1});
    for (const part of from) for (const link of (up ? incoming : outgoing)[part.index]) {
      const peer = up ? link.from : link.to;
      if (!RUNS.has(link.relation) || own.has(peer) || (TEST.test(peer.file) && !TEST.test(n.file))) continue;
      const at = number(link.line), known = found.get(peer);
      if (known) { known.times++; known.into?.add(part.id); if (at && (!known.at || at < known.at)) known.at = at; }
      else found.set(peer, {node:peer, relation:link.relation, at, file:link.file || part.file, inferred:link.inferred, times:1, ...(up && whole && {into:new Set([part.id])})});
    }
    if (up) for (const step of [...found.values()]) if (mountedTwice(step.node, found)) found.delete(step.node);
    return [...found.values()].sort((a, b) => up ? a.node.file.localeCompare(b.node.file) || (a.at ?? 0) - (b.at ?? 0) : (a.at ?? 1e9) - (b.at ?? 1e9));
  }

  return function flow({nodeId, up = false} = {}) {
    const start = byId.get(nodeId);
    if (!start) return null;
    let total = 0, cut = false;
    const make = (n, step) => ({id:n.id, label:n.label, owner:owner(n), file:n.file || null, line:number(n.line), layer:layerOf(n),
      relation:step?.relation ?? null, at:step?.at ? {file:step.file, line:step.at} : null, inferred:step?.inferred ?? false, times:step?.times ?? 1, again:false, ...(step?.into && {into:[...step.into]}), children:[], helpers:[]});
    const root = make(start), seen = new Set([start]), queue = [[start, root, 0, true]];
    // Breadth first, so something used twice is spelled out where it comes first from the top.
    for (let i = 0; i < queue.length; i++) {
      const [n, item, depth, whole] = queue[i];
      let list = steps(n, up, whole);
      if (up && list.length > MAX_CALLERS) { item.more = list.length - MAX_CALLERS; list = list.slice(0, MAX_CALLERS); }
      for (const step of list) {
        const child = make(step.node, step);
        if (!up && isHelper(step.node, n, step.relation)) { item.helpers.push(child); continue; }
        if (total >= MAX_NODES) { cut = true; break; }
        total++; item.children.push(child);
        if (seen.has(step.node)) { child.again = steps(step.node, up, false).length > 0; continue; }
        seen.add(step.node);
        if (depth + 1 < MAX_DEPTH) queue.push([step.node, child, depth + 1, !up && (WHOLE.has(step.relation) || step.relation === 'contains' && inner(step.node).length > 0)]);
        else if (steps(step.node, up, false).length) cut = true;
      }
    }
    return {root, total, cut};
  };
}
