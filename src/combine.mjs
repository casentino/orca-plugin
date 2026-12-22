// Joins graphs: the backend links into one project's graph, and several projects into one.
const segments = path => path.split('/').filter(Boolean);
const isVariable = part => part.includes('{');
const sameSegments = (a, b) => a.length === b.length && a.every((part, i) => isVariable(part) || isVariable(b[i]) || part === b[i])
  && a.some((part, i) => !isVariable(part) && part === b[i]);

const folders = file => segments(file ?? '').slice(0, -1);
// One repository can hold the same service twice; a call means the copy it sits next to.
function nearest(targets, file) {
  if (targets.length < 2) return targets;
  const here = folders(file), near = targets.map(t => { const there = folders(t.file); let n = 0; while (n < here.length && here[n] === there[n]) n++; return n; }), most = Math.max(...near);
  return targets.filter((_, i) => near[i] === most);
}

// Which endpoint an HTTP call reaches, or which task a name means. Read from text, so always inferred.
function connect(calls, endpoints, tasks) {
  const byMethod = new Map();
  for (const endpoint of endpoints) {
    const [method, path] = endpoint.label.split(' '), item = {id:endpoint.id, method, parts:segments(path ?? ''), prefix:endpoint._prefix === true, file:endpoint.source_file};
    if (byMethod.has(method)) byMethod.get(method).push(item); else byMethod.set(method, [item]);
  }
  const links = new Map();
  for (const call of calls) {
    let targets;
    if (call.kind === 'task') targets = tasks.filter(t => t.name === call.name || t.name.endsWith('.' + call.name) || call.name.endsWith('.' + t.name));
    else {
      const parts = segments(call.path), known = call.method ? [...(byMethod.get(call.method) ?? []), ...(byMethod.get('ANY') ?? [])] : [...byMethod.values()].flat();
      targets = known.filter(e => sameSegments(parts, e.parts));
      if (!targets.length) targets = known.filter(e => e.prefix && parts.length > e.parts.length && sameSegments(parts.slice(0, e.parts.length), e.parts));
      // `/orders/me` fits `/orders/{id}` too, and `/orders/{x}` fits `/orders/me`: a word means the word, a value the value.
      const spelled = t => t.parts.filter((part, i) => part === parts[i] || (isVariable(part) && isVariable(parts[i] ?? ''))).length, most = Math.max(0, ...targets.map(spelled));
      targets = targets.filter(t => spelled(t) === most);
      // Without a method in the code, a plain request is the likeliest.
      if (!call.method && targets.some(t => t.method === 'GET')) targets = targets.filter(t => t.method === 'GET');
      // `{BASE_URL}/orders/`: the base can hold the start of the address.
      const short = call.partial ? parts : call.bare ? segments(call.bare) : null;
      if (!targets.length && short) targets = known.filter(e => e.parts.length >= short.length && sameSegments(short, e.parts.slice(-short.length)));
    }
    targets = nearest(targets, call.source_file);
    // Several services answering to one address: no way to tell which, so claim nothing.
    if (targets.length !== 1 || targets[0].id === call.source) continue;
    const relation = call.kind === 'task' ? 'enqueues' : 'calls_api', key = `${call.source}\n${targets[0].id}\n${relation}`;
    if (!links.has(key)) links.set(key, {source:call.source, target:targets[0].id, relation, confidence:'INFERRED', source_file:call.source_file, source_location:call.source_location, weight:1});
  }
  return [...links.values()];
}

/** `backend` is what backend.py wrote; it may be older than the graph, so links to missing nodes are dropped. */
export function withBackend(raw, backend, joined = true) {
  if (!backend) return raw;
  const ids = new Set(raw.nodes.map(n => String(n.id)));
  // An address is kept for the code it routes to, a table for the code that uses it.
  const reached = new Set((backend.links ?? []).flatMap(l => ids.has(l.target) ? [l.source] : ids.has(l.source) ? [l.target] : []));
  const added = (backend.nodes ?? []).filter(n => !ids.has(n.id) && reached.has(n.id));
  for (const n of added) ids.add(n.id);
  const calls = (backend.calls ?? []).filter(c => ids.has(c.source));
  const tasks = Object.entries(backend.tasks ?? {}).filter(([, id]) => ids.has(id)).map(([name, id]) => ({name, id}));
  const links = [...(backend.links ?? []), ...(joined ? connect(calls, added.filter(n => n._origin !== 'table'), tasks) : [])].filter(l => ids.has(l.source) && ids.has(l.target));
  return {...raw, nodes:[...raw.nodes, ...added], links:[...(raw.links ?? raw.edges), ...links]};
}

// Every Django project has these; sharing the name says nothing about sharing the data.
const FRAMEWORK_TABLE = /^(auth|django|celery|djcelery|silk|authtoken|oauth2_provider|social_auth|token_blacklist|admin|easy_thumbnails|reversion|guardian|taggit)_/;
/** A table that projects can share, so merged graphs keep one node for it. */
export const sharedTable = n => n._origin === 'table' && !FRAMEWORK_TABLE.test(String(n.label));
/** The id a shared table has in a merged graph. Known databases keep equal table names apart: `shop.order` is not `ops.order`. */
export const sharedTableId = n => n.database ? `table:${n.database}.${n.label}` : String(n.id);
/** The same for a node as the engine gives it: the merged id of a table projects share, or null. */
export const mergedTableOf = n => n?.table && !FRAMEWORK_TABLE.test(String(n.label)) ? sharedTableId(n) : null;

/** Two projects can have the same folder name; the second one gets a number. */
export function projectNames(names) {
  const taken = new Set();
  return names.map(base => {
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base}-${n}`;
    taken.add(name);
    return name;
  });
}

/** Parts are `{name, root, raw, labels, backend, calls}`, where `calls` is what web.mjs found. Files become `<project>/<path>`; `roots` maps the project back. */
export function mergeGraphs(parts) {
  const nodes = [], links = [], calls = [], endpoints = [], tasks = [], labels = {}, roots = new Map(), seen = new Set();
  const names = projectNames(parts.map(part => part.name));
  let communities = 0;
  for (const [i, part] of parts.entries()) {
    const name = names[i];
    roots.set(name, part.root);
    const graph = withBackend(part.raw, part.backend, false), numbers = new Map();
    const tables = new Map(graph.nodes.filter(sharedTable).map(n => [String(n.id), sharedTableId(n)]));
    const id = value => { const own = String(typeof value === 'object' && value ? value.id : value); return tables.get(own) ?? `${name}::${own}`; }, file = value => value ? `${name}/${value}` : '';
    for (const n of graph.nodes) {
      if (seen.has(tables.get(String(n.id)))) continue;
      const own = String(n.community ?? n.community_id ?? 'unassigned');
      if (!numbers.has(own)) {
        numbers.set(own, communities++);
        const label = part.labels?.[own];
        if (typeof label === 'string' && label && !/^community \S+$/i.test(label)) labels[numbers.get(own)] = `${name}: ${label}`;
      }
      const node = {...n, id:id(n.id), source_file:file(n.source_file ?? n.file), community:numbers.get(own)};
      nodes.push(node);
      seen.add(node.id);
      if (n._origin === 'backend') endpoints.push(node);
    }
    const ids = new Set(graph.nodes.map(n => String(n.id)));
    for (const l of graph.links ?? graph.edges) links.push({...l, source:id(l.source), target:id(l.target), source_file:file(l.source_file), ...(Array.isArray(l.also_seen) && {also_seen:l.also_seen.map(s => ({...s, ...(s?.source_file && {source_file:file(s.source_file)})}))})});
    for (const c of [...(part.backend?.calls ?? []), ...(part.calls ?? [])]) if (ids.has(c.source)) calls.push({...c, source:id(c.source), source_file:file(c.source_file)});
    for (const [task, target] of Object.entries(part.backend?.tasks ?? {})) if (ids.has(target)) tasks.push({name:task, id:id(target)});
  }
  return {raw:{nodes, links:[...links, ...connect(calls, endpoints, tasks)]}, labels, roots};
}
