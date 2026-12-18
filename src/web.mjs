// Finds where TypeScript and JavaScript code calls an HTTP address. The code is read as text, never run.
import {access,readFile,realpath} from 'node:fs/promises';
import path from 'node:path';
import {TEST} from './flow.mjs';

export const WEB_VERSION = 3;
const CODE = /\.(ts|tsx|js|jsx|mts|mjs|vue)$/, SKIPPED = /(^|\/)(__mocks__|mocks?|stories|storybook|node_modules|dist|\.[^/]+)\/|[.-](mock|mocks|stories|min|d)\.\w+$/i;
const WORTH = /\/v\d+\/|\burl\s*:|\bfetch\s*\(|\.(get|post|put|patch|delete)\b|\bmakeEntry\.|\bendpoint\s*=/, MAX_CHARS = 1_000_000, AT_ONCE = 32;
const VERBS = 'GET|POST|PUT|PATCH|DELETE';

/** Text in quotes with what surrounds it: the brackets it sits in and the names being declared there. Comments are passed over. */
export function literals(text) {
  const found = [], open = [], names = [null];
  const quoted = i => {
    const quote = text[i]; let value = '';
    for (i++; i < text.length && text[i] !== quote; i++) {
      if (text[i] === '\\') { value += text[++i] ?? ''; continue; }
      if (text[i] === '\n' && quote !== '`') break;
      if (quote === '`' && text[i] === '$' && text[i + 1] === '{') { i = expression(i + 2); value += '{}'; continue; }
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
      const [end, value] = quoted(i);
      found.push({value, at:i, end, groups:open.slice(-6), names:names.filter(Boolean)});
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
const ENTRY = /\bmakeEntry\.\w+\s*\(\s*(?:(?:async\s*)?(?:\([^()]*\)|[\w$]+)\s*(?::[^=()]*)?=>\s*)?$/;
// `<FileDownloadButton endpoint="/x" method="get" />`
const PROP = /\bendpoint\s*=\s*\{?\s*$/;
const ASKED = /\burl\s*:\s*$|\bfetch\s*(<[^()]*>)?\(\s*$|\.(get|post|put|patch|delete)\s*(<[^()]*>)?\(\s*$/;

/** The method a JSX element says in its `method` prop; a download is a GET. */
function tagMethod(text, item) {
  const start = text.lastIndexOf('<', item.at), end = text.indexOf('>', item.end);
  const said = /\bmethod\s*=\s*\{?\s*['"`](get|post|put|patch|delete)['"`]/i.exec(text.slice(start < 0 ? item.at : start, end < 0 ? undefined : end));
  return said ? said[1].toUpperCase() : 'GET';
}

export function callsIn(text) {
  const calls = [];
  for (const item of literals(text)) {
    let value = item.value.trim();
    const before = text.slice(Math.max(0, item.at - 200), item.at), prop = PROP.test(before);
    // A prop can leave out the first slash.
    if (prop && /^[\w][\w.-]*\//.test(value)) value = `/${value}`;
    const versioned = /^(?:https?:\/\/[^/?#]*|\{\})?(\/v\d+\/[^\s]*)$/.exec(value);
    const asked = versioned ? null : /^(?:\{\})?(\/[\w{][^\s]*)$/.exec(value);
    if (!versioned && !(asked && (ASKED.test(before) || ENTRY.test(before) || prop))) continue;
    value = (versioned ?? asked)[1].replace(/[?#].*$/, '');
    if (value.endsWith('/') && /^\s*\+/.test(text.slice(item.end + 1, item.end + 20))) value += '{}';
    // `/reviews${query}`: what is glued to the last word is the query.
    value = value.replace(/([\w-])\{\}$/, '$1');
    if (!/\/[\w-]/.test(value.replace(/^\/v\d+/, ''))) continue;
    calls.push({method:prop ? tagMethod(text, item) : method(text, item), path:value, partial:!versioned, line:text.slice(0, item.at).split('\n').length, names:item.names});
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
  const calls = [], bases = new Map(), queue = [...files.keys()], real = await realpath(root), packages = new Map();
  // The folder of the nearest package.json: in a monorepo each app has its own server and its own base.
  const packageOf = file => {
    const folder = path.dirname(file);
    if (!packages.has(folder)) packages.set(folder, access(path.join(real, folder, 'package.json')).then(() => folder, () => folder === '.' || folder === '' ? '.' : packageOf(folder)));
    return packages.get(folder);
  };
  await Promise.all(Array.from({length:AT_ONCE}, async () => {
    for (let file; (file = queue.pop()) !== undefined;) {
      let text;
      try {
        const at = await realpath(path.join(real, file));
        if (!at.startsWith(real + path.sep)) continue;
        text = await readFile(at, 'utf8');
      } catch { continue; }
      if (text.length > MAX_CHARS) continue;
      // `https://api.example.com/v2`: where this package's shorter addresses start.
      const found = [...text.matchAll(/["'`]https?:\/\/[^/"'`\s]+(\/v\d+)\/?["'`]/g)], worth = WORTH.test(text);
      if (!found.length && !worth) continue;
      const home = await packageOf(file), counted = bases.get(home) ?? bases.set(home, new Map()).get(home);
      for (const [, base] of found) counted.set(base, (counted.get(base) ?? 0) + 1);
      if (!worth) continue;
      const nodes = files.get(file), whole = nodes.find(n => n.label === path.basename(file));
      for (const call of callsIn(text)) {
        const line = n => Number(/\d+/.exec(n.source_location)?.[0]) || 0;
        const maker = call.names.toReversed().map(name => nodes.filter(n => String(n.label).replace(/^\./, '').replace(/\(\)$/, '') === name && line(n) <= call.line).sort((a, b) => line(b) - line(a))[0]).find(Boolean) ?? whole;
        if (maker) calls.push({source:String(maker.id), kind:'http', method:call.method, path:call.path, partial:call.partial, source_file:file, source_location:`L${call.line}`, home});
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
