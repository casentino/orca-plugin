// The call drawing: a card per file, holding the addresses and methods that tie it to other files. Pure, like the engine.
import {INSIDE, RUNS, TEST, HELPER_FILE, isAddress, layerOf} from './flow.mjs';
// `EASY` is how many cards can be taken in at once: without a depth, the drawing goes as deep as that allows.
const MAX_ROWS = 5, FOCUS_ROWS = 12, MAX_CARDS = 24, EASY = 10, UNIT_CORE = 7, UNIT_ENTRANCES = 5, MAX_DEPTH = 3;
const ENTRANCE = new Set(['처리', '화면']);
const number = line => Number(/\d+/.exec(line)?.[0]) || null;

export function createCards({nodes, byId, outgoing, incoming, flow}) {
  const fileNodes = new Map(nodes.filter(n => n.file && n.file.split('/').pop() === n.label).map(n => [n.file, n.id]));
  const ownerOf = n => incoming[n.index].find(l => l.relation === 'method')?.from ?? null;
  // `/orders` and `/v14/orders` for one handler: the longer one says it all.
  function addresses(n) {
    const found = [...new Set(incoming[n.index].filter(l => l.relation === 'routes_to').map(l => l.from.label))];
    return found.filter(label => {
      const [method, path = ''] = label.split(' ');
      return !found.some(other => other !== label && other.startsWith(method + ' ') && other.endsWith(path));
    });
  }

  /** Collects calls between files; `card` is made of what they touch. */
  function drawing() {
    const links = new Map(), hop = new Map(), inner = [];
    return {
      links, hop,
      reach(file, steps) { if (!hop.has(file) || hop.get(file) > steps) hop.set(file, steps); },
      add(from, to, {relation, inferred = false, at = null}) {
        if (isAddress(from) || isAddress(to) || !from.file || !to.file || from === to) return;
        if (from.file === to.file) { inner.push({from:from.id, to:to.id}); return; }
        const key = from.id + '\n' + to.id, known = links.get(key);
        if (known) { known.times++; known.inferred &&= inferred; }
        else links.set(key, {from, to, relation, inferred, at, times:1});
      },
      result({picked = null, choose = files => files.slice(0, MAX_CARDS), further = new Map(), extra = {}} = {}) {
        const near = new Map();
        for (const {from, to} of links.values()) for (const [a, b] of [[from, to], [to, from]]) (near.get(a.file) ?? near.set(a.file, new Set()).get(a.file)).add(b.file);
        if (picked?.file) near.set(picked.file, near.get(picked.file) ?? new Set());
        const files = [...near.keys()].sort((a, b) => (hop.get(a) ?? 0) - (hop.get(b) ?? 0) || near.get(b).size - near.get(a).size || a.localeCompare(b));
        const shown = new Set(choose(files, near)), drawn = [...links.values()].filter(l => shown.has(l.from.file) && shown.has(l.to.file));
        const parts = new Map([...shown].map(file => [file, new Map()]));
        for (const {from, to} of drawn) for (const [n, other] of [[from, to], [to, from]]) (parts.get(n.file).get(n) ?? parts.get(n.file).set(n, new Set()).get(n)).add(other);
        // An address whose handler only calls code beside it would otherwise go missing.
        for (const {from} of inner) { const n = byId.get(from); if (parts.has(n.file) && !parts.get(n.file).has(n) && addresses(n).length) parts.get(n.file).set(n, new Set()); }
        // A class or file is the card itself; its name needs no row of its own.
        if (picked?.file && shown.has(picked.file) && !outgoing[picked.index].some(l => INSIDE.has(l.relation))) parts.get(picked.file).set(picked, parts.get(picked.file).get(picked) ?? new Set());
        const spell = ({n, addresses}) => ({id:n.id, label:n.label, owner:ownerOf(n)?.label ?? null, line:number(n.line), addresses, picked:n === picked});
        const cards = [...parts].filter(([file, found]) => found.size || file === picked?.file).map(([file, found]) => {
          const rows = [...found].map(([n, others]) => ({n, ties:others.size, addresses:addresses(n)}));
          // What the person picked, then addresses, then what the most other code hangs on.
          rows.sort((a, b) => (b.n === picked) - (a.n === picked) || b.addresses.length - a.addresses.length || b.ties - a.ties || (number(a.n.line) ?? 0) - (number(b.n.line) ?? 0));
          const most = file === picked?.file ? FOCUS_ROWS : MAX_ROWS, kept = rows.slice(0, most).sort((a, b) => (number(a.n.line) ?? 0) - (number(b.n.line) ?? 0));
          return {id:fileNodes.get(file) ?? rows[0]?.n.id ?? picked.id, file, layer:layerOf({id:'', file}), focus:file === picked?.file, further:further.get(file) ?? null,
            rows:kept.map(spell), more:rows.slice(most).map(spell)};
        });
        return {cards, links:drawn.map(({from, to, ...rest}) => ({from:from.id, fromFile:from.file, to:to.id, toFile:to.file, ...rest})),
          inner:inner.filter(l => shown.has(byId.get(l.from).file) && l.from !== l.to), hidden:files.length - cards.length, ...extra};
      }
    };
  }

  const wanted = (n, includeInferred, link) => includeInferred || !link.inferred;

  /** From one piece of code: what leads to it and what it leads to, a few files away. `expanded` files go one further. */
  function around({start, depth, down, includeInferred, expanded}) {
    const draw = drawing(), further = new Map(), open = new Set(expanded);
    let cut = false;
    draw.reach(start.file, 0);
    for (const side of down ? ['down', 'up'] : ['up']) {
      const tree = flow({nodeId:start.id, up:side === 'up'}), beyond = new Map();
      cut ||= tree.cut;
      const walk = (item, steps, limit) => {
        const here = byId.get(item.id);
        for (const child of item.children) {
          const there = byId.get(child.id);
          if (!wanted(there, includeInferred, child)) continue;
          if (isAddress(there) || !there.file) continue;
          const away = here.file !== there.file && child.relation !== 'contains', next = steps + away;
          const reach = away && open.has(`${side}:${here.file}`) ? Math.max(limit, next) : limit;
          if (next > reach) { (beyond.get(here.file) ?? beyond.set(here.file, new Set()).get(here.file)).add(there.file); continue; }
          // A caller of a class or file is drawn to the very method it calls.
          if (side === 'up') for (const id of child.into ?? [here.id]) draw.add(there, byId.get(id), child);
          else if (child.relation !== 'contains') draw.add(here, there, child);
          draw.reach(there.file, next);
          walk(child, next, reach);
        }
      };
      walk(tree.root, 0, depth);
      for (const [file, others] of beyond) {
        const unseen = [...others].filter(f => !draw.hop.has(f)).length;
        if (unseen) further.set(file, {...further.get(file), [side]:unseen});
      }
    }
    return draw.result({picked:start, further, extra:{cut, depth}});
  }

  /** The files of one domain, screen or page that lean on each other the most. */
  function within({files, includeInferred}) {
    const draw = drawing(), all = new Set();
    for (const n of nodes) if (n.file && files.has(n.file) && !TEST.test(n.file) && !HELPER_FILE.test(n.file)) {
      all.add(n.file);
      for (const link of outgoing[n.index]) if (RUNS.has(link.relation) && link.relation !== 'routes_to' && files.has(link.to.file) && !TEST.test(link.to.file) && !HELPER_FILE.test(link.to.file) && wanted(n, includeInferred, link)) draw.add(n, link.to, {relation:link.relation, inferred:link.inferred, at:number(link.line)});
    }
    // What the rest leans on, and the addresses or screens that lead there.
    const found = draw.result({choose(files, near) {
      const core = files.filter(f => !ENTRANCE.has(layerOf({id:'', file:f}))).slice(0, UNIT_CORE), ties = f => core.filter(c => near.get(f).has(c)).length;
      const entrances = files.filter(f => !core.includes(f) && ENTRANCE.has(layerOf({id:'', file:f}))).sort((a, b) => ties(b) - ties(a)).slice(0, UNIT_ENTRANCES + UNIT_CORE - core.length);
      return [...core, ...entrances];
    }});
    return {...found, hidden:all.size - found.cards.length};
  }

  /** The shortest way between two, by calls if there is one. */
  function between({nodeId, targetNodeId}) {
    const start = byId.get(nodeId), end = byId.get(targetNodeId);
    if (!start || !end) return null;
    for (const follows of [l => RUNS.has(l.relation) || INSIDE.has(l.relation), () => true]) {
      const back = new Map([[start, null]]), queue = [start];
      for (let i = 0; i < queue.length && !back.has(end); i++) for (const link of [...outgoing[queue[i].index], ...incoming[queue[i].index]]) {
        const peer = link.from === queue[i] ? link.to : link.from;
        if (!follows(link) || back.has(peer) || (TEST.test(peer.file) && peer !== end)) continue;
        back.set(peer, link); queue.push(peer);
      }
      if (!back.has(end)) continue;
      const draw = drawing();
      for (let n = end; back.get(n);) { const link = back.get(n); draw.add(link.from, link.to, {relation:link.relation, inferred:link.inferred, at:number(link.line)}); n = link.from === n ? link.to : link.from; }
      return draw.result({picked:start});
    }
    return {cards:[], links:[], inner:[], hidden:0};
  }

  return function cards({mode = 'ego', nodeId, targetNodeId, depth, includeInferred = true, expanded = [], files} = {}) {
    if (mode === 'community') return within({files:files ?? new Set(), includeInferred});
    if (mode === 'path') return between({nodeId, targetNodeId});
    let start = byId.get(nodeId);
    if (!start) return null;
    // An address is drawn as a line in the card of the code that answers it.
    if (isAddress(start)) start = outgoing[start.index].find(l => l.relation === 'routes_to')?.to ?? start;
    const at = steps => around({start, depth:steps, down:mode !== 'blast', includeInferred, expanded});
    if (depth) return at(Math.max(1, Math.min(MAX_DEPTH, Math.floor(depth))));
    let best = at(1);
    for (let steps = 2; steps <= MAX_DEPTH; steps++) { const next = at(steps); if (next.cards.length + next.hidden > EASY) break; best = next; }
    return best;
  };
}
