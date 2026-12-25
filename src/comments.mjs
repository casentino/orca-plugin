// The comment the author wrote on a piece of code: the one right above it, and a Python docstring.
// Read as text, never run. Markers (//, #, /** */, """) are taken off.

const HASH = /\.(py|pyi|rb|sh|ya?ml|toml|r)$/i, MOST_LINES = 40, MOST_CHARS = 4000;
const QUOTES = /^[rRbBuU]{0,2}("""|''')/;

const clean = lines => {
  const out = lines.map(line => line.trim());
  while (out.length && !out[0]) out.shift();
  while (out.length && !out.at(-1)) out.pop();
  return out;
};

/** The docstring that opens a Python body or module, from line index `at`. */
function docstring(lines, at) {
  const first = QUOTES.exec(lines[at]?.trim() ?? '');
  if (!first) return null;
  const quote = first[1], start = lines[at].trim().slice(first[0].length), found = [];
  if (start.includes(quote)) return clean([start.slice(0, start.indexOf(quote))]);
  found.push(start);
  for (let i = at + 1; i < lines.length && i < at + 60; i++) {
    const end = lines[i].indexOf(quote);
    if (end >= 0) { found.push(lines[i].slice(0, end)); return clean(found); }
    found.push(lines[i]);
  }
  return null;
}

/** Comment lines right above line index `at`, decorators in between passed over. */
function above(lines, at, hash) {
  let i = at - 1;
  while (i >= 0 && /^\s*@/.test(lines[i])) i--;
  if (i < 0) return null;
  const found = [];
  if (!hash && /\*\/\s*$/.test(lines[i])) {
    // Every line of the block is comment: `code(); /* note */` is not a comment on what follows.
    for (; i >= 0 && /^\s*(\/\*|\*)/.test(lines[i]); i--) {
      found.unshift(lines[i].replace(/\*\/\s*$/, '').replace(/^\s*\/\*\*?/, '').replace(/^\s*\*(?!\/)\s?/, ''));
      if (/^\s*\/\*/.test(lines[i])) return clean(found);
    }
    return null;
  }
  const mark = hash ? /^\s*#(?![!])\s?/ : /^\s*\/\/\/?\s?/;
  for (; i >= 0 && mark.test(lines[i]); i--) found.unshift(lines[i].replace(mark, ''));
  return found.length ? clean(found) : null;
}

const DECLARES = name => new RegExp(`^\\s*(export\\s+)?(default\\s+)?(async\\s+)?(def|class|function\\*?|const|let|var|interface|type|fun|func)\\s+${name.replace(/[$]/g, '\\$')}\\b|^\\s*(async\\s+)?${name.replace(/[$]/g, '\\$')}\\s*\\(`);

/** The line (1-based) that declares `label` nearest to `line`, for a graph made before the file last changed. */
export function declared(lines, line, label) {
  const name = /[\w$]+/.exec(String(label ?? '').replace(/^\./, ''))?.[0];
  if (!name) return line;
  const says = DECLARES(name);
  if (says.test(lines[line - 1] ?? '')) return line;
  let best = null;
  for (let i = 0; i < lines.length; i++) if (says.test(lines[i]) && (best === null || Math.abs(i + 1 - line) < Math.abs(best - line))) best = i + 1;
  // Not declared by that name (an address, a route): the graph's line stands.
  return best ?? line;
}

/** The comment on the code at `line` (1-based) of a file split into lines; with no line, the one at the top of the file. With `label`, a line that moved is found again. */
export function commentAt(lines, line, file, label) {
  if (line && label) line = declared(lines, line, label);
  const hash = HASH.test(file ?? ''), python = /\.pyi?$/i.test(file ?? ''), parts = [];
  if (!line) {
    let i = 0;
    while (i < lines.length && (/^\s*$/.test(lines[i]) || /^#!|^#.*coding[:=]/.test(lines[i]))) i++;
    const top = python ? docstring(lines, i) : null;
    if (top?.length) parts.push(top);
    else if (i < lines.length && (hash ? /^\s*#/.test(lines[i]) : /^\s*(\/\/|\/\*)/.test(lines[i]))) {
      let end = i;
      if (!hash && /^\s*\/\*/.test(lines[i])) while (end < lines.length - 1 && !lines[end].includes('*/')) end++;
      else while (end < lines.length - 1 && (hash ? /^\s*#/ : /^\s*\/\//).test(lines[end + 1])) end++;
      // Right on top of code, it is that code's comment, not the file's.
      const next = lines[end + 1];
      const block = next === undefined || /^\s*$/.test(next) || /^\s*(import|from|require|package|using|#include|['"]use )/.test(next) ? above(lines, end + 1, hash) : null;
      if (block?.length) parts.push(block);
    }
  } else {
    const at = line - 1;
    if (at < 0 || at >= lines.length) return null;
    if (python && /^\s*(async\s+)?(def|class)\b/.test(lines[at])) {
      // The body starts after the line that ends the signature.
      let end = at;
      while (end < lines.length - 1 && end < at + 20 && !/:\s*(#.*)?$/.test(lines[end])) end++;
      let body = end + 1;
      while (body < lines.length && /^\s*$/.test(lines[body])) body++;
      const doc = docstring(lines, body);
      if (doc?.length) parts.push(doc);
    }
    const written = above(lines, at, hash);
    if (written?.length) parts.push(written);
  }
  if (!parts.length) return null;
  const text = parts.map(p => p.join('\n')).join('\n---\n').split('\n').slice(0, MOST_LINES).join('\n');
  return text.length > MOST_CHARS ? `${text.slice(0, MOST_CHARS)}…` : text;
}
