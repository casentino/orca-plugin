// The code of one node, as text to read in a drawing: from its decorators to the end of its body.
// Read as text, never run. Where a body ends is guessed from indents (Python) or from brackets (the rest).
import {declared} from './comments.mjs';

export const MOST_CODE_LINES = 200;
const PYTHON = /\.pyi?$/i;
const OPENS = '([{', CLOSES = ')]}';
// A line ending like this goes on to the next one.
const GOES_ON = /(=>|[=(\[{&|?:<]|\b(?:extends|implements|return|await|new))\s*$/;
// After one of these, a slash starts a regex; after a name or a bracket, it divides.
const BEFORE_REGEX = /[(,=:[!&|?{;+\-*%~^]/;
// A chain goes on from the line before: `foo()` then `.then(…)`.
const CHAINED = /^\s*(\?\.|\.(?!\.))/;

const indentOf = text => /^\s*/.exec(text)[0].replace(/\t/g, '    ').length;
const blank = text => /^\s*$/.test(text);

/** How deep in brackets each line leaves the code, strings and comments passed over. */
function bracketScanner(hash) {
  // `templates`: the depth each `${` of a template literal was opened at, so its `}` goes back into the text.
  let depth = 0, quote = null, block = false;
  const templates = [];
  /** Where a regex starting at `i` ends, or -1 when the slash only divides. */
  const regexEnd = (text, i) => {
    let inClass = false;
    for (let j = i + 1; j < text.length; j++) {
      const c = text[j];
      if (c === '\\') j++;
      else if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) return j;
    }
    return -1;
  };
  return text => {
    let before = '';
    for (let i = 0; i < text.length; i++) {
      const c = text[i], two = text.slice(i, i + 2);
      if (block) { if (two === '*/') { block = false; i++; } continue; }
      if (quote) {
        if (c === '\\') i++;
        else if (quote === '`' && two === '${') { templates.push(depth); quote = null; i++; }
        else if (quote.length === 3 ? text.startsWith(quote, i) : c === quote) { i += quote.length - 1; quote = null; }
        continue;
      }
      if (hash ? c === '#' : two === '//') break;
      if (!hash && two === '/*') { block = true; i++; continue; }
      if (!hash && c === '/' && (!before || BEFORE_REGEX.test(before))) {
        const end = regexEnd(text, i);
        if (end > 0) { i = end; before = '/'; continue; }
      }
      if (!/\s/.test(c)) before = c;
      const triple = text.slice(i, i + 3);
      if (hash && (triple === '"""' || triple === "'''")) { quote = triple; i += 2; continue; }
      if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
      if (c === '}' && templates.length && templates.at(-1) === depth) { templates.pop(); quote = '`'; continue; }
      if (OPENS.includes(c)) depth++; else if (CLOSES.includes(c)) depth--;
    }
    // A one-quote string ends with its line, except a template literal.
    if (quote && quote !== '`' && quote.length === 1) quote = null;
    return {depth, inside:Boolean(quote || block || templates.length)};
  };
}

/** The last line index of a Python definition starting at `at`: its signature, then every line indented under it. */
function pythonEnd(lines, at) {
  const scan = bracketScanner(true), base = indentOf(lines[at]);
  let i = at, state = scan(lines[i]);
  // The header goes on while brackets or a string are open.
  while ((state.depth > 0 || state.inside) && i < lines.length - 1) state = scan(lines[++i]);
  const header = lines[i];
  if (!/:\s*(#.*)?$/.test(header)) return i;
  let end = i;
  for (let j = i + 1; j < lines.length; j++) {
    const text = lines[j];
    if (state.inside || state.depth > 0) { state = scan(text); end = j; continue; }
    if (blank(text)) continue;
    if (indentOf(text) <= base) break;
    state = scan(text);
    end = j;
  }
  return end;
}

/** The last line index of code starting at `at`, where brackets close again and the line does not go on. */
function bracketEnd(lines, at) {
  const scan = bracketScanner(false);
  for (let i = at; i < lines.length; i++) {
    const {depth, inside} = scan(lines[i]);
    if (inside || depth > 0) continue;
    const code = lines[i].replace(/\/\/.*$/, '').replace(/\/\*.*?\*\/\s*$/, '');
    let next = i + 1;
    while (next < lines.length && blank(lines[next])) next++;
    if (!GOES_ON.test(code) && !CHAINED.test(lines[next] ?? '')) return i;
  }
  return lines.length - 1;
}

/** Where the code at `line` (1-based) is: `{start, end, at}`, 1-based and inclusive, from its decorators to the end of its body; `at` is its own line. */
export function codeSpan(lines, line, file, label) {
  if (label) line = declared(lines, line, label);
  const at = line - 1;
  if (at < 0 || at >= lines.length) return null;
  let start = at;
  while (start > 0 && /^\s*@/.test(lines[start - 1])) start--;
  const end = PYTHON.test(file ?? '') ? pythonEnd(lines, at) : bracketEnd(lines, at);
  return {start:start + 1, end:end + 1, at:at + 1};
}

/** The code at `line` (1-based) of a file split into lines: `{start, lines, more}`, `start` 1-based. With `label`, a line that moved is found again. Without a line, the top of the file. */
export function codeAt(lines, line, file, label) {
  if (!lines.length) return null;
  if (!line) {
    const shown = lines.slice(0, MOST_CODE_LINES);
    while (shown.length && blank(shown.at(-1))) shown.pop();
    return {start:1, lines:shown, more:lines.length > MOST_CODE_LINES};
  }
  const span = codeSpan(lines, line, file, label);
  if (!span) return null;
  const start = span.start - 1, end = span.end - 1;
  const last = Math.min(end, start + MOST_CODE_LINES - 1);
  const shown = lines.slice(start, last + 1);
  // The indent of its first line goes, so a method inside a class reads from the left edge. A line less indented (a docstring) stays as written.
  const cut = indentOf(shown[0]);
  const unindent = text => { const flat = text.replace(/\t/g, '    '); return flat.slice(Math.min(cut, indentOf(flat))); };
  return {start:start + 1, lines:shown.map(text => (blank(text) ? '' : unindent(text))), more:end > last};
}
