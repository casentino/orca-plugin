// The call drawing: a card per file, holding the addresses and methods that tie it to other files. Pure, like the engine.
import {INSIDE, RUNS, TEST, HELPER_FILE, isAddress, isTable, layerOf} from './flow.mjs';
/** Each table is a card of its own, named `DB/<database>/<table>` (or `DB/<table>`), so they stand in a column of their own like an ERD. */
export const TABLES = 'DB';
const cardOf = n => isTable(n) ? `${TABLES}/${n.database ? `${n.database}/` : ''}${n.label}` : n.file;
const isTables = file => file === TABLES || file.startsWith(`${TABLES}/`);
// `EASY` is how many cards can be taken in at once: without a depth, the drawing goes as deep as that allows.
/** The most cards one drawing holds. */
export const MAX_CARDS = 24;
// A table is drawn from drawn code up to this many calls away, through code left out of the drawing.
const TABLE_HOPS = 5, TABLE_SEARCH = 4000;
const MAX_ROWS = 5, FOCUS_ROWS = 12, EASY = 10, UNIT_CARDS = 12, EACH_MORE = 4, MAX_DEPTH = 3, MAX_BETWEEN = 5, TIED = 12;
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

  const answers = n => isAddress(n) ? outgoing[n.index].find(l => l.relation === 'routes_to')?.to ?? n : n;

  /** The tables code ends up using, through calls in its own project: each with how many calls away and whether the way was only guessed. */
  function tablesFrom(start) {
    const found = new Map(), seen = new Map([[start, {hops:0, inferred:false}]]), queue = [start];
    for (let i = 0; i < queue.length && seen.size < TABLE_SEARCH; i++) {
      const here = queue[i], {hops, inferred} = seen.get(here);
      if (hops >= TABLE_HOPS) continue;
      for (const link of outgoing[here.index]) {
        if (!RUNS.has(link.relation) || link.relation === 'calls_api' || link.relation === 'routes_to') continue;
        const there = link.to, way = {hops:hops + 1, inferred:inferred || Boolean(link.inferred)};
        if (isTable(there)) { const known = found.get(there); if (!known || known.hops > way.hops) found.set(there, {...way, relation:link.relation}); continue; }
        if (seen.has(there) || isAddress(there) || !there.file || TEST.test(there.file)) continue;
        seen.set(there, way);
        queue.push(there);
      }
    }
    return found;
  }

  /** Collects calls between files; `card` is made of what they touch. */
  function drawing() {
    const links = new Map(), hop = new Map(), inner = [];
    return {
      links, hop,
      reach(file, steps) { if (!hop.has(file) || hop.get(file) > steps) hop.set(file, steps); },
      // A call to an address is drawn to the code that answers it, whose card names the address.
      add(from, called, {relation, inferred = false, at = null}) {
        const to = answers(called);
        if (isAddress(from) || isAddress(to) || !from.file || !to.file || from === to) return;
        if (cardOf(from) === cardOf(to)) { inner.push({from:from.id, to:to.id}); return; }
        const key = from.id + '\n' + to.id, known = links.get(key);
        if (known) { known.times++; known.inferred &&= inferred; }
        else links.set(key, {from, to, relation, inferred, at, times:1});
      },
      result({picked = [], groupOf = () => null, choose = files => files.slice(0, MAX_CARDS), further = new Map(), extra = {}} = {}) {
        const near = new Map(), nearBy = () => {
          near.clear();
          for (const {from, to} of links.values()) for (const [a, b] of [[from, to], [to, from]]) (near.get(cardOf(a)) ?? near.set(cardOf(a), new Set()).get(cardOf(a))).add(cardOf(b));
          for (const n of picked) if (n.file) near.set(cardOf(n), near.get(cardOf(n)) ?? new Set());
        };
        nearBy();
        const starts = new Set(picked), focused = new Set(picked.map(cardOf));
        const files = [...near.keys()].sort((a, b) => (hop.get(a) ?? 0) - (hop.get(b) ?? 0) || near.get(b).size - near.get(a).size || a.localeCompare(b));
        const shown = new Set(choose(files.filter(f => !isTables(f) || focused.has(f)), near));
        // Every table the drawn code uses is drawn, also through code left out: that line is dashed, as a way not drawn in full.
        const onCards = new Set(picked.filter(n => shown.has(cardOf(n))));
        for (const {from, to} of links.values()) for (const n of [from, to]) if (shown.has(cardOf(from)) && shown.has(cardOf(to)) && !isTable(n)) onCards.add(n);
        for (const {from} of inner) { const n = byId.get(from); if (shown.has(cardOf(n))) onCards.add(n); }
        // A table reached only through code left out gets one line, from the drawn code nearest to it.
        const through = new Map();
        for (const n of onCards) for (const [table, way] of tablesFrom(n)) {
          if (way.hops === 1) { if (!links.has(n.id + '\n' + table.id)) this.add(n, table, way); continue; }
          const known = through.get(table);
          if (!known || known.way.hops > way.hops) through.set(table, {n, way});
        }
        for (const [table, {n, way}] of through) if (![...links.values()].some(l => l.to === table && onCards.has(l.from))) this.add(n, table, {relation:way.relation, inferred:true});
        nearBy();
        // The tables come along, past the cards counted.
        for (const file of near.keys()) if (isTables(file) && [...near.get(file)].some(f => shown.has(f))) shown.add(file);
        // Foreign keys between the tables drawn, as in an ERD.
        for (const n of nodes) if (isTable(n) && shown.has(cardOf(n))) for (const link of outgoing[n.index]) if (link.relation === 'references' && isTable(link.to) && link.to !== n && shown.has(cardOf(link.to))) this.add(n, link.to, {relation:'references', at:null});
        const drawn = [...links.values()].filter(l => shown.has(cardOf(l.from)) && shown.has(cardOf(l.to)));
        const parts = new Map([...shown].map(file => [file, new Map()]));
        for (const {from, to} of drawn) for (const [n, other] of [[from, to], [to, from]]) (parts.get(cardOf(n)).get(n) ?? parts.get(cardOf(n)).set(n, new Set()).get(n)).add(other);
        // An address whose handler only calls code beside it would otherwise go missing.
        for (const {from} of inner) { const n = byId.get(from); if (parts.has(cardOf(n)) && !parts.get(cardOf(n)).has(n) && addresses(n).length) parts.get(cardOf(n)).set(n, new Set()); }
        // A class or file is the card itself; its name needs no row of its own.
        for (const n of picked) if (shown.has(cardOf(n)) && !outgoing[n.index].some(l => INSIDE.has(l.relation))) parts.get(cardOf(n)).set(n, parts.get(cardOf(n)).get(n) ?? new Set());
        const spell = ({n, addresses}) => ({id:n.id, label:n.label, owner:ownerOf(n)?.label ?? null, line:number(n.line), addresses, picked:starts.has(n)});
        const cards = [...parts].filter(([file, found]) => found.size || focused.has(file)).map(([file, found]) => {
          const rows = [...found].map(([n, others]) => ({n, ties:others.size, addresses:addresses(n)}));
          // What the person picked, then addresses, then what the most other code hangs on.
          rows.sort((a, b) => starts.has(b.n) - starts.has(a.n) || b.addresses.length - a.addresses.length || b.ties - a.ties || (number(a.n.line) ?? 0) - (number(b.n.line) ?? 0));
          const most = focused.has(file) ? FOCUS_ROWS : MAX_ROWS, kept = rows.slice(0, most).sort((a, b) => (number(a.n.line) ?? 0) - (number(b.n.line) ?? 0));
          const tables = isTables(file);
          return {id:(!tables && fileNodes.get(file)) || rows[0]?.n.id || picked.find(n => cardOf(n) === file).id, file, group:tables ? null : groupOf(file), layer:tables ? 'DB 테이블' : layerOf({id:'', file}), focus:focused.has(file), further:further.get(file) ?? null, ...(tables && {tables:true}),
            rows:kept.map(spell), more:rows.slice(most).map(spell)};
        });
        return {cards, links:drawn.map(({from, to, ...rest}) => ({from:from.id, fromFile:cardOf(from), to:to.id, toFile:cardOf(to), ...rest})),
          inner:inner.filter(l => shown.has(cardOf(byId.get(l.from))) && l.from !== l.to), hidden:files.length - cards.length, ...extra};
      }
    };
  }

  const wanted = (n, includeInferred, link) => includeInferred || !link.inferred;

  // Past an address: from the code that calls it straight to the code that answers it, or back.
  function pass(step, item, side) {
    const address = byId.get(step.id);
    if (!isAddress(address)) return [step];
    if (side === 'up') return step.children.map(caller => ({...caller, into:step.into ?? [item.id]}));
    const to = answers(address);
    return to === address ? [] : [{children:[], ...step.children.find(next => next.id === to.id), id:to.id, relation:step.relation, inferred:step.inferred, at:step.at}];
  }

  /** From one or more pieces of code: what leads to it and what it leads to, a few files away. `expanded` files go one further. */
  function around({starts, depth, down, includeInferred, expanded}) {
    const draw = drawing(), open = new Set(expanded), beyond = {up:new Map(), down:new Map()}, further = new Map();
    let cut = false;
    for (const start of starts) draw.reach(cardOf(start), 0);
    for (const start of starts) for (const side of down ? ['down', 'up'] : ['up']) {
      const tree = flow({nodeId:start.id, up:side === 'up'});
      cut ||= tree.cut;
      const walk = (item, steps, limit) => {
        const here = byId.get(item.id);
        for (const child of item.children.flatMap(step => pass(step, item, side))) {
          const there = byId.get(child.id);
          if (!wanted(there, includeInferred, child)) continue;
          if (isAddress(there) || !there.file) continue;
          const at = cardOf(here), to = cardOf(there), away = at !== to && child.relation !== 'contains', next = steps + away;
          const reach = away && open.has(`${side}:${at}`) ? Math.max(limit, next) : limit;
          if (next > reach) { (beyond[side].get(at) ?? beyond[side].set(at, new Set()).get(at)).add(to); continue; }
          // A caller of a class or file is drawn to the very method it calls.
          if (side === 'up') for (const id of child.into ?? [here.id]) draw.add(there, byId.get(id), child);
          else if (child.relation !== 'contains') draw.add(here, there, child);
          draw.reach(to, next);
          walk(child, next, reach);
        }
      };
      walk(tree.root, 0, depth);
    }
    for (const side of ['up', 'down']) for (const [file, others] of beyond[side]) {
      const unseen = [...others].filter(f => !draw.hop.has(f)).length;
      if (unseen) further.set(file, {...further.get(file), [side]:unseen});
    }
    return draw.result({picked:starts, further, extra:{cut, depth}});
  }

  /** The ways from one group to an address another group answers, through shared code that belongs to neither. Shortest first. */
  function ties(owner, includeInferred) {
    const ways = [];
    for (const n of nodes) for (const call of outgoing[n.index]) {
      const answer = call.relation === 'calls_api' ? answers(call.to) : null, group = answer && owner.get(answer.file);
      if (!group || isAddress(answer) || TEST.test(n.file) || !wanted(n, includeInferred, call)) continue;
      const back = new Map([[n, call]]), queue = [[n, 0]];
      for (const [here, steps] of queue) {
        const own = owner.get(here.file);
        if (own) { if (own !== group) { const way = []; for (let at = here; ; at = back.get(at).to) { way.push(back.get(at)); if (at === n) break; } ways.push(way); } continue; }
        if (steps < MAX_BETWEEN) for (const link of incoming[here.index]) if (RUNS.has(link.relation) && !back.has(link.from) && link.from.file && !TEST.test(link.from.file) && wanted(link.from, includeInferred, link)) { back.set(link.from, link); queue.push([link.from, steps + 1]); }
      }
    }
    return ways.sort((a, b) => a.length - b.length);
  }

  /** The files of a domain, screen or page that lean on each other the most; of several, above all the ones that tie them together. */
  function within({groups, includeInferred}) {
    const owner = new Map(groups.flatMap(group => [...group.files].map(file => [file, group])));
    const draw = drawing(), all = new Set();
    for (const n of nodes) if (n.file && owner.has(n.file) && !TEST.test(n.file) && !HELPER_FILE.test(n.file)) {
      all.add(n.file);
      for (const link of outgoing[n.index]) if (RUNS.has(link.relation) && link.relation !== 'routes_to' && owner.has(answers(link.to).file) && !TEST.test(answers(link.to).file) && !HELPER_FILE.test(answers(link.to).file) && wanted(n, includeInferred, link)) draw.add(n, link.to, {relation:link.relation, inferred:link.inferred, at:number(link.line)});
    }
    const must = new Set();
    if (groups.length > 1) for (const way of ties(owner, includeInferred)) {
      const files = way.flatMap(link => [link.from.file, answers(link.to).file]).filter(f => !must.has(f));
      if (must.size + new Set(files).size > TIED) continue;
      for (const file of files) { must.add(file); all.add(file); }
      for (const link of way) if (!(owner.has(link.from.file) && owner.has(answers(link.to).file))) draw.add(link.from, link.to, {relation:link.relation, inferred:link.inferred, at:number(link.line)});
    }
    // What the rest leans on, and the addresses or screens that lead there.
    const found = draw.result({choose(files, near) {
      const across = f => [...near.get(f)].filter(other => owner.get(other) !== owner.get(f)).length;
      const entrance = f => ENTRANCE.has(layerOf({id:'', file:f}));
      const each = Math.max(2, Math.floor(Math.min(MAX_CARDS, UNIT_CARDS + EACH_MORE * (groups.length - 1)) / groups.length));
      const ranked = [...files].sort((a, b) => across(b) - across(a)), own = group => ranked.filter(f => owner.get(f) === group);
      const core = new Map(groups.map(group => [group, own(group).filter(f => !entrance(f)).slice(0, Math.ceil(each * 0.58))])), all = [...core.values()].flat();
      const leaning = f => all.filter(c => near.get(f).has(c)).length;
      const rest = groups.flatMap(group => [...core.get(group), ...own(group).filter(entrance).sort((a, b) => leaning(b) - leaning(a)).slice(0, each - core.get(group).length)]);
      // What ties the groups together comes first; that is why they were picked together.
      return [...new Set([...[...must].filter(f => near.has(f)), ...rest])].slice(0, Math.min(MAX_CARDS, Math.max(each * groups.length, must.size + groups.length)));
    }, groupOf:file => groups.length > 1 ? owner.get(file)?.name ?? null : null});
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
      return draw.result({picked:[start]});
    }
    return {cards:[], links:[], inner:[], hidden:0};
  }

  return function cards({mode = 'ego', nodeId, targetNodeId, depth, includeInferred = true, expanded = [], groups = [], nodeIds} = {}) {
    if (mode === 'community') return within({groups, includeInferred});
    if (mode === 'path') return between({nodeId, targetNodeId});
    // An address is drawn as a line in the card of the code that answers it.
    const starts = [...new Set((nodeIds ?? [nodeId]).map(id => byId.get(id)).filter(Boolean).map(answers))].slice(0, MAX_CARDS);
    if (!starts.length) return null;
    const at = steps => around({starts, depth:steps, down:mode !== 'blast', includeInferred, expanded});
    if (depth) return at(Math.max(1, Math.min(MAX_DEPTH, Math.floor(depth))));
    let best = at(1);
    for (let steps = 2; steps <= MAX_DEPTH; steps++) { const next = at(steps); if (next.cards.length + next.hidden > EASY + EACH_MORE * (starts.length - 1)) break; best = next; }
    return best;
  };
}
