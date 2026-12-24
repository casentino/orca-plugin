// Finds where TypeScript and JavaScript code calls an HTTP address. The code is read as text, never run.
import {access,readFile,realpath} from 'node:fs/promises';
import path from 'node:path';
import {TEST} from './flow.mjs';

export const WEB_VERSION = 8;
const CODE = /\.(ts|tsx|js|jsx|mts|mjs|vue)$/, SKIPPED = /(^|\/)(__mocks__|mocks?|stories|storybook|node_modules|dist|\.[^/]+)\/|[.-](mock|mocks|stories|min|d)\.\w+$/i;
const WORTH = /\/v\d+\/|\burl\s*:|\bfetch\s*\(|\.(get|post|put|patch|delete)\b|\bmakeEntry\.|\bendpoint\s*=|\.setEndpoint\s*\(/, MAX_CHARS = 1_000_000, AT_ONCE = 32;
const VERBS = 'GET|POST|PUT|PATCH|DELETE';

/** Text in quotes with what surrounds it: the brackets it sits in and the names being declared there. Comments are passed over. */
export function literals(text) {
  const found = [], open = [], names = [null];
  let filled = [];
  const quoted = i => {
    const quote = text[i]; let value = '';
    for (i++; i < text.length && text[i] !== quote; i++) {
      if (text[i] === '\\') { value += text[++i] ?? ''; continue; }
      if (text[i] === '\n' && quote !== '`') break;
      if (quote === '`' && text[i] === '$' && text[i + 1] === '{') { const from = i + 2; i = expression(from); filled.push(text.slice(from, i)); value += '{}'; continue; }
      value += text[i];
    }
    return [i, value];
  };
  // To the brace that ends `${…}`.
  const expression = i => {
    for (let deep = 0; i < text.length; i++) {
      if ('\'"`'.includes(text[i])) i = quoted(i)[0];
      else if (text[i] === '{') deep++;
      else if (text[i] === '}' && deep-- === 0) return i;
    }
    return i;
  };
  let before = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (/\s/.test(c)) continue;
    if (c === '/' && text[i + 1] === '/') { i = text.indexOf('\n', i); if (i < 0) break; continue; }
    if (c === '/' && text[i + 1] === '*') { i = text.indexOf('*/', i + 2) + 1; if (i < 1) break; continue; }
    if (c === '/' && '(,=:[!&|?;'.includes(before || ';')) { // a regular expression
      let set = false;
      for (i++; i < text.length && text[i] !== '\n' && (set || text[i] !== '/'); i++) { if (text[i] === '\\') i++; else if (text[i] === '[') set = true; else if (text[i] === ']') set = false; }
    } else if ('\'"`'.includes(c)) {
      filled = [];
      const [end, value] = quoted(i);
      found.push({value, at:i, end, groups:open.slice(-6), names:names.filter(Boolean), filled});
      i = end;
    } else if ('({['.includes(c)) { open.push({kind:c, start:i, end:text.length}); names[open.length] = null; }
    else if (')}]'.includes(c)) { const group = open.pop(); if (group) group.end = i; names.length = open.length + 1; }
    else if (c === ';') names[open.length] = null;
    else if (/[\w$]/.test(c)) {
      const word = /^[\w$]+/.exec(text.slice(i, i + 80))[0];
      const named = /^(?:const|let|var|function\*?|class)\s+([\w$]+)/.exec(text.slice(i, i + 160));
      if (named) { names[open.length] = named[1]; i += named[0].length - 1; before = 'a'; continue; }
      if (/^(interface|type|import|enum)$/.test(word) && before !== '.') names[open.length] = null;
      // `async load() {` in a class, `load: () =>` in an object.
      else if (open.at(-1)?.kind === '{' && /^[\w$]+\s*(\([^()]*\)\s*(:[^{}=;]+)?\{|:\s*(async\s*)?(\([^()]*\)|[\w$]+)\s*=>)/.test(text.slice(i, i + 300)) && !/^(if|for|while|switch|catch|return)$/.test(word)) names[open.length] = word;
      i += word.length - 1;
    }
    before = c;
  }
  return found;
}

function method(text, item) {
  const direct = /\.(get|post|put|patch|delete)\s*(<[^()]*>)?\s*\(\s*$/.exec(text.slice(Math.max(0, item.at - 200), item.at));
  if (direct) return direct[1].toUpperCase();
  for (const [i, group] of [...item.groups].reverse().entries()) {
    // The body of a function can hold other calls; only what wraps this one speaks for it.
    if (group.kind === '{' && i > 0) continue;
    const inside = text.slice(group.start, group.end), said = new RegExp(`\\bmethod\\s*:\\s*['"\`](${VERBS})\\b|(?<![\\w.'"\`])(${VERBS})(?![\\w'"\`])`, 'i').exec(inside);
    if (said && (said[1] || said[2] === said[2].toUpperCase())) return (said[1] ?? said[2]).toUpperCase();
  }
  for (const name of [...item.names].reverse()) { const verb = /^(get|post|put|patch|delete)(?=[A-Z_])/.exec(name); if (verb) return verb[1].toUpperCase(); }
  return null;
}

/** The calls in one file: `{method, path, partial, line, names}`. A null method was not to be found. */
// `makeEntry.ENDPOINT_PARAM((p: P) => `/x`)`: the address, or what the function given first returns.
// `makeEntry.ENDPOINT_PARAM((p) => makeEndpoint(['x'], p))` too.
const ENTRY = /\bmakeEntry\.\w+\s*\(\s*(?:(?:async\s*)?(?:\([^()]*\)|[\w$]+)\s*(?::[^=()]*)?=>\s*)?(?:makeEndpoint\s*\(\s*\[\s*)?$/;
const WORD = /(?<![\w.'"`])(GET|POST|PUT|PATCH|DELETE)(?![\w'"`])/;
const escape = word => word.replace(/\$/g, '\\$');

/** `makeEndpoint(QueryKey, p)` with `const QueryKey = ['x']`: the list written in its place. Lines stay where they were. */
function spelled(text) {
  if (!/\bmakeEndpoint\s*\(/.test(text)) return text;
  return text.replace(/\bmakeEndpoint\s*\(\s*([\w$]+)\b(?!\s*\()/g, (whole, name) => {
    const list = new RegExp(`\\b(?:const|let|var)\\s+${escape(name)}\\s*(?::[^=;]+)?=\\s*\\[\\s*(['"\`])([^'"\`\\n]*)\\1`).exec(text);
    return list ? `makeEndpoint([${list[1]}${list[2]}${list[1]}]` : whole;
  });
}

/** To the bracket that closes the one at `start`, past what is quoted. */
function closing(text, start) {
  for (let i = start, deep = 0; i < text.length; i++) {
    const c = text[i];
    if ('\'"`'.includes(c)) { const end = text.indexOf(c, i + 1); if (end < 0) return text.length; i = end; }
    else if ('([{'.includes(c)) deep++;
    else if (')]}'.includes(c) && --deep === 0) return i;
  }
  return text.length;
}

/** An entry made apart from its request: the method in the `flow(entry, GET, …)` that uses it. */
function flowMethod(text, holder) {
  if (!holder) return null;
  const uses = new RegExp(`\\b${escape(holder)}\\b`);
  for (const found of text.matchAll(/\bflow\s*\(/g)) {
    const open = found.index + found[0].length - 1, inside = text.slice(open, closing(text, open) + 1);
    if (uses.test(inside)) { const verb = WORD.exec(inside); if (verb) return verb[1]; }
  }
  return null;
}

/** The top-level declarations built, directly or through others, from `holder`. */
export function builtFrom(text, holder) {
  const declared = [...text.matchAll(/^(?:export\s+(?:default\s+)?)?(?:const|let|var|(?:async\s+)?function\*?|class)\s+([\w$]+)/gm)];
  const parts = declared.map((m, i) => ({name:m[1], text:text.slice(m.index + m[0].length, declared[i + 1]?.index ?? text.length)}));
  const reached = new Set([holder]);
  for (let grew = true; grew;) {
    grew = false;
    for (const part of parts) if (!reached.has(part.name) && [...reached].some(name => new RegExp(`(?<![\\w$])${escape(name)}(?![\\w$])`).test(part.text))) { reached.add(part.name); grew = true; }
  }
  reached.delete(holder);
  return [...reached];
}
// `createAPI().setEndpoint('/x').setMethod('POST').generate()`, or `.setEndpoint(({id}) => `coupon/${id}`)`.
const CHAIN = /\.setEndpoint\s*\(\s*(?:(?:async\s*)?(?:\([^()]*\)|[\w$]+)\s*(?::[^=()]*)?=>\s*)?$/;

/** The `.setMethod('X')` of the same chain, before or after; without one the request is axios's GET. */
function chainMethod(text, item) {
  const start = Math.max(text.lastIndexOf(';', item.at), text.lastIndexOf('createAPI', item.at), 0), stop = text.indexOf('.generate(', item.end);
  const said = /\.setMethod\s*\(\s*['"`](get|post|put|patch|delete)['"`]/i.exec(text.slice(start, stop < 0 ? item.end + 400 : stop));
  return said ? said[1].toUpperCase() : 'GET';
}
// `/export/${getQueryString(…)}`: what fills the end is the query, not a part of the path.
const QUERY = /query|search|stringify|URLSearchParams/i;

// `<FileDownloadButton endpoint="/x" method="get" />`
const PROP = /\bendpoint\s*=\s*\{?\s*$/;
const ASKED = /\burl\s*:\s*$|\bfetch\s*(<[^()]*>)?\(\s*$|\.(get|post|put|patch|delete)\s*(<[^()]*>)?\(\s*$/;

/** The method a JSX element says in its `method` prop; a download is a GET. */
function tagMethod(text, item) {
  const start = text.lastIndexOf('<', item.at), end = text.indexOf('>', item.end);
  const said = /\bmethod\s*=\s*\{?\s*['"`](get|post|put|patch|delete)['"`]/i.exec(text.slice(start < 0 ? item.at : start, end < 0 ? undefined : end));
  return said ? said[1].toUpperCase() : 'GET';
}

// Addresses kept in a table by key, as `{[API_NAME.PAY_STATUS]: ({id}) => ({url: `/${API_NAME.ORDERS}/${id}`, method: 'POST'})}`,
// and asked for by the key through the function that reads the table: `generateRequestConfig(API_NAME.PAY_STATUS, {id})`.
const ENUM = /\benum\s+([\w$]+)\s*\{([^{}]*)\}/g, ENUM_OBJECT = /\b(?:const|let|var)\s+([\w$]+)\s*(?::[^=;{]+)?=\s*\{([^{}]*)\}\s*(?:as\s+const\b)?/g;
const ENTRY_KEY = /\[\s*([\w$]+)\.([\w$]+)\s*\]\s*:/g;

/** The string enums of a file, and objects of strings used like them: `API_NAME.ORDERS` → `orders`. */
export function enumsIn(text, into = new Map()) {
  for (const [whole, name, body] of [...text.matchAll(ENUM), ...text.matchAll(ENUM_OBJECT)]) {
    // Comments go first: a block comment can run over lines and hold commas of its own.
    const members = body.replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (found, quote) => quote ? found : ' ').split(',').map(part => part.trim()).filter(Boolean);
    const object = !whole.includes('enum'), pair = object ? /^([\w$]+|'[^']*'|"[^"]*")\s*:\s*(['"`])([^'"`]*)\2$/ : /^([\w$]+)\s*=\s*(['"`])([^'"`]*)\2$/;
    const read = members.map(part => pair.exec(part));
    // An object is taken only when every member is a string: anything else is not used as names.
    if (!read.length || (object && read.some(r => !r))) continue;
    for (const r of read) if (r) into.set(`${name}.${r[1].replace(/^['"]|['"]$/g, '')}`, r[3]);
  }
  return into;
}

/** To the comma or bracket that ends the value starting at `start`, past what is quoted and bracketed. */
function valueEnd(text, start) {
  for (let i = start, deep = 0; i < text.length; i++) {
    const c = text[i];
    if ('\'"`'.includes(c)) { const end = text.indexOf(c, i + 1); if (end < 0) return text.length; i = end; }
    else if ('([{'.includes(c)) deep++;
    else if (')]}'.includes(c)) { if (deep-- === 0) return i; }
    else if (c === ',' && deep === 0) return i;
  }
  return text.length;
}

/** The name of the object an entry at `at` is written in: `const API_URLS: {[k: string]: () => C} = {`, whatever its type says. */
function tableName(text, at) {
  let open = -1;
  for (let i = at - 1, deep = 0; i >= 0; i--) {
    const c = text[i];
    if ('}])'.includes(c)) deep++;
    else if ('{[('.includes(c)) { if (deep === 0) { open = c === '{' ? i : -1; break; } deep--; }
  }
  if (open < 0) return null;
  const before = text.slice(Math.max(0, open - 2000), open);
  if (!/=\s*$/.test(before)) return null;
  return [...before.matchAll(/(?:const|let|var)\s+([\w$]+)/g)].at(-1)?.[1] ?? null;
}

/** The keyed addresses a file holds, by `ENUM.KEY`, and the names that read them: the table's and the functions that index it. */
export function keyedIn(text, names) {
  const addresses = new Map(), readers = new Set(), spans = [];
  const entries = [...text.matchAll(ENTRY_KEY)];
  if (!entries.length) return {addresses, readers, spans};
  const strings = literals(text), tables = new Set();
  for (const entry of entries) {
    const start = entry.index + entry[0].length, end = valueEnd(text, start), span = text.slice(start, end);
    const url = strings.find(item => item.at > start && item.at < end && /\burl\s*:\s*$/.test(text.slice(Math.max(0, item.at - 40), item.at)));
    if (!url) continue;
    let n = 0;
    const path = url.value.trim().replace(/\{\}/g, () => { const filled = (url.filled[n++] ?? '').trim(); return names.get(filled) ?? '{}'; }).replace(/[?#].*$/, '');
    const address = path.startsWith('/') ? path : `/${path}`;
    if (!/\/[\w-]/.test(address)) continue;
    const said = /\bmethod\s*:\s*['"`](get|post|put|patch|delete)['"`]/i.exec(span);
    addresses.set(`${entry[1]}.${entry[2]}`, {path:address, method:said ? said[1].toUpperCase() : 'GET'});
    spans.push([start, end]);
    const table = tableName(text, entry.index);
    if (table) tables.add(table);
  }
  for (const table of tables) {
    readers.add(table);
    const used = new RegExp(`(?<![\\w$])${escape(table)}\\s*\\[\\s*([\\w$]+)\\s*\\]`, 'g');
    for (const use of text.matchAll(used)) {
      // The function around `TABLE[param]` that takes `param` first reads the table by key.
      const before = text.slice(Math.max(0, use.index - 2000), use.index);
      const made = [...before.matchAll(/(?:function\s*\*?\s*([\w$]+)\s*(?:<[^()]*>)?\s*\(\s*([\w$]+)|(?:const|let|var)\s+([\w$]+)\s*(?::[^=;]+)?=\s*(?:async\s*)?(?:<[^()]*>)?\s*\(\s*([\w$]+))/g)].at(-1);
      if (made && (made[2] ?? made[4]) === use[1]) readers.add(made[1] ?? made[3]);
    }
  }
  return {addresses, readers, spans};
}

/** Each key handed to a reader of a keyed table, written in its place as the request it stands for, so it is read like any other.
 * Lines stay where they were. */
export function keyedWritten(text, keyed) {
  if (!keyed?.addresses.size || !keyed.readers.size) return text;
  const readers = [...keyed.readers].map(escape).join('|');
  return text.replace(new RegExp(`((?<![\\w$.])(?:${readers})\\s*(?:<[^()]*>)?\\s*[([]\\s*)([\\w$]+\\.[\\w$]+)\\b`, 'g'), (whole, call, key) => {
    const found = keyed.addresses.get(key);
    return found ? `${call}{url: '${found.path.replace(/'/g, '')}', method: '${found.method}'}` : whole;
  });
}

/** `table`: where a file's keyed addresses are written; they are called where they are asked for by key, not there. */
export function callsIn(original, keyed = null, table = []) {
  const calls = [], text = spelled(keyedWritten(original, keyed));
  for (const item of literals(text)) {
    if (table.some(([start, end]) => item.at > start && item.at < end)) continue;
    let value = item.value.trim();
    const before = text.slice(Math.max(0, item.at - 200), item.at), prop = PROP.test(before), entry = ENTRY.test(before), chain = CHAIN.test(before);
    // A prop, a makeEndpoint list or a createAPI chain can leave out the first slash.
    if ((prop && /^[\w][\w.-]*\//.test(value)) || ((entry || chain) && /^[\w][\w.-]*(\/|$)/.test(value))) value = `/${value}`;
    if (value.endsWith('/{}') && QUERY.test(item.filled.at(-1) ?? '')) value = value.slice(0, -2);
    const versioned = /^(?:https?:\/\/[^/?#]*|\{\})?(\/v\d+\/[^\s]*)$/.exec(value);
    const asked = versioned ? null : /^(?:\{\})?(\/[\w{][^\s]*)$/.exec(value);
    if (!versioned && !(asked && (ASKED.test(before) || entry || prop || chain))) continue;
    value = (versioned ?? asked)[1].replace(/[?#].*$/, '');
    if (value.endsWith('/') && /^\s*\+/.test(text.slice(item.end + 1, item.end + 20))) value += '{}';
    // `/reviews${query}`: what is glued to the last word is the query.
    value = value.replace(/([\w-])\{\}$/, '$1');
    if (!/\/[\w-]/.test(value.replace(/^\/v\d+/, ''))) continue;
    calls.push({method:prop ? tagMethod(text, item) : chain ? chainMethod(text, item) : method(text, item) ?? (entry ? flowMethod(text, item.names[0]) : null), path:value, partial:!versioned, line:text.slice(0, item.at).split('\n').length, names:item.names, ...(entry && {entry:true})});
  }
  return calls;
}

/** Every call in a project, tied to the symbol in its graph that makes it. */
export async function webCalls(root, raw) {
  const files = new Map();
  for (const n of raw.nodes) {
    const file = n.source_file;
    if (!file || !CODE.test(file) || SKIPPED.test(file) || TEST.test(file)) continue;
    (files.get(file) ?? files.set(file, []).get(file)).push(n);
  }
  const calls = [], bases = new Map(), real = await realpath(root), packages = new Map();
  const read = async file => {
    try {
      const at = await realpath(path.join(real, file));
      if (!at.startsWith(real + path.sep)) return null;
      const text = await readFile(at, 'utf8');
      return text.length > MAX_CHARS ? null : text;
    } catch { return null; }
  };
  // First the string enums and the keyed address tables, which the calls in any file can use.
  const names = new Map(), tableTexts = [];
  let queue = [...files.keys()];
  await Promise.all(Array.from({length:AT_ONCE}, async () => {
    for (let file; (file = queue.pop()) !== undefined;) {
      const text = await read(file);
      if (!text) continue;
      if (/\benum\s|\bas\s+const\b/.test(text)) enumsIn(text, names);
      if (/\[\s*[\w$]+\.[\w$]+\s*\]\s*:/.test(text) && /\burl\s*:/.test(text)) tableTexts.push([file, text]);
    }
  }));
  const keyed = {addresses:new Map(), readers:new Set()}, tables = new Map();
  for (const [file, text] of tableTexts) {
    const found = keyedIn(text, names);
    if (found.spans.length) tables.set(file, found.spans);
    for (const [key, address] of found.addresses) keyed.addresses.set(key, address);
    if (found.addresses.size) for (const reader of found.readers) keyed.readers.add(reader);
  }
  queue = [...files.keys()];
  // The folder of the nearest package.json: in a monorepo each app has its own server and its own base.
  const packageOf = file => {
    const folder = path.dirname(file);
    if (!packages.has(folder)) packages.set(folder, access(path.join(real, folder, 'package.json')).then(() => folder, () => folder === '.' || folder === '' ? '.' : packageOf(folder)));
    return packages.get(folder);
  };
  await Promise.all(Array.from({length:AT_ONCE}, async () => {
    for (let file; (file = queue.pop()) !== undefined;) {
      const original = await read(file);
      if (!original) continue;
      const text = keyedWritten(original, keyed);
      // `https://api.example.com/v2`: where this package's shorter addresses start.
      const found = [...text.matchAll(/["'`]https?:\/\/[^/"'`\s]+(\/v\d+)\/?["'`]/g)], worth = WORTH.test(text);
      if (!found.length && !worth) continue;
      const home = await packageOf(file), counted = bases.get(home) ?? bases.set(home, new Map()).get(home);
      for (const [, base] of found) counted.set(base, (counted.get(base) ?? 0) + 1);
      if (!worth) continue;
      const nodes = files.get(file), whole = nodes.find(n => n.label === path.basename(file));
      for (const call of callsIn(text, null, tables.get(file))) {
        const line = n => Number(/\d+/.exec(n.source_location)?.[0]) || 0;
        const named = name => String(name).replace(/^\./, '').replace(/\(\)$/, '');
        const maker = call.names.toReversed().map(name => nodes.filter(n => named(n.label) === name && line(n) <= call.line).sort((a, b) => line(b) - line(a))[0]).find(Boolean);
        // `const entry = makeEntry…` is passed as a value to what makes the request, such as a hook: that makes the call too.
        const built = (maker && !call.entry) || !call.names.length ? [] : builtFrom(text, call.names[0]).flatMap(name => nodes.filter(n => named(n.label) === name && n !== maker)).slice(0, 5);
        for (const by of maker ? [maker, ...built] : built.length ? built : whole ? [whole] : []) calls.push({source:String(by.id), kind:'http', method:call.method, path:call.path, partial:call.partial, source_file:file, source_location:`L${call.line}`, home});
      }
    }
  }));
  for (const call of calls) {
    const [base] = [...bases.get(call.home) ?? []].sort((a, b) => b[1] - a[1])[0] ?? [];
    // The base can belong to an outside service: `bare` keeps the address as written to try when the long one fits nothing.
    if (call.partial && base) { call.bare = call.path; call.path = base + call.path; call.partial = false; }
    delete call.home;
  }
  return calls.sort((a, b) => a.source_file.localeCompare(b.source_file) || Number(a.source_location.slice(1)) - Number(b.source_location.slice(1)));
}
