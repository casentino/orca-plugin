// What a project changed since it left its main branch, read with Git, and which drawn code those changes fall in.
// Compared as a pull request is: from where the branch left main, to the files as they are now, edits not committed included.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {codeSpan} from './code.mjs';

const run = promisify(execFile);
/** Lines of one change shown at most; a longer one is cut. */
export const MOST_DIFF_LINES = 400;
const MOST_REMOVED = 12, MOST_REMOVED_LINES = 120, MOST_CHANGED_FILES = 400;
// Asking the remote again within this long gives what was fetched last time.
const FETCH_AGAIN_MS = 60_000, FETCH_MS = 25_000;
const fetched = new Map();

const indentOf = text => /^\s*/.exec(text)[0].replace(/\t/g, '    ').length;

/** Runs Git in `root`, paths named relative to it and never asked for a password. */
function git(root, args, timeout = 20_000) {
  return run('git', ['-C', root, '-c', 'core.quotePath=false', ...args], {
    timeout, maxBuffer:64 * 1024 * 1024,
    env:{...process.env, GIT_OPTIONAL_LOCKS:'0', GIT_TERMINAL_PROMPT:'0', LC_ALL:'C'}
  }).then(result => result.stdout);
}

/** The branch the project is merged into: origin's default, else origin/main or origin/master, else a local main or master. */
async function mainOf(root) {
  const named = await git(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']).then(text => text.trim()).catch(() => '');
  for (const ref of [named, 'origin/main', 'origin/master', 'main', 'master'].filter(Boolean)) {
    const full = ref.startsWith('origin/') ? `refs/remotes/${ref}` : `refs/heads/${ref}`;
    if (await git(root, ['rev-parse', '--verify', '--quiet', full]).then(() => true, () => false)) return ref;
  }
  return null;
}

/** Brings origin's main up to date, at most once a minute unless `force`. What went wrong is given back, not thrown. */
async function fetchMain(root, ref, force) {
  if (!ref.startsWith('origin/')) return {fetched:false};
  const last = fetched.get(root);
  if (!force && last && Date.now() - last.at < FETCH_AGAIN_MS) return last.result;
  const branch = ref.slice('origin/'.length);
  const result = await git(root, ['fetch', '--quiet', '--no-tags', '--no-recurse-submodules', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`], FETCH_MS)
    .then(() => ({fetched:true}), error => ({fetched:false, fetchError:String(error.stderr || error.message || error).trim().split('\n').at(-1).slice(0, 200)}));
  fetched.set(root, {at:Date.now(), result});
  return result;
}

/** Reads `git diff` output: each file with how it changed and its hunks, each line `[kind, old line, new line, text]`. A removed line carries the new line it was removed before. */
export function parseDiff(text) {
  const files = [];
  let file = null, hunk = null, oldAt = 0, newAt = 0;
  const pathOf = (value) => value === '/dev/null' ? null : value.replace(/^[ab]\//, '').replace(/\t.*$/, '');
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      file = {status:'M', old:null, path:null, hunks:[], binary:false};
      files.push(file); hunk = null;
      const pair = /^diff --git a\/(.*) b\/(.*)$/.exec(line);
      if (pair) { file.old = pair[1]; file.path = pair[2]; }
      continue;
    }
    if (!file) continue;
    if (!hunk) {
      if (line.startsWith('new file mode')) file.status = 'A';
      else if (line.startsWith('deleted file mode')) file.status = 'D';
      else if (line.startsWith('rename from ')) { file.status = 'R'; file.old = line.slice(12); }
      else if (line.startsWith('rename to ')) file.path = line.slice(10);
      else if (line.startsWith('Binary files')) file.binary = true;
      else if (line.startsWith('--- ')) file.old = pathOf(line.slice(4)) ?? file.old;
      else if (line.startsWith('+++ ')) file.path = pathOf(line.slice(4)) ?? file.path;
    }
    const head = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (head) { hunk = []; file.hunks.push(hunk); oldAt = Number(head[1]); newAt = Number(head[2]); continue; }
    if (!hunk) continue;
    const kind = line[0];
    if (kind === ' ') hunk.push([' ', oldAt++, newAt++, line.slice(1)]);
    else if (kind === '+') hunk.push(['+', null, newAt++, line.slice(1)]);
    else if (kind === '-') hunk.push(['-', oldAt++, newAt, line.slice(1)]);
  }
  return files;
}

/** The change inside lines `start`–`end` (1-based) of a file's new text: `{status, added, removed, lines, more}`, or null when none of it changed.
 * Lines removed just after its last line count when they were indented under its first, as the end of a Python body is.
 * With `edge`, so do lines removed just before its first: what it replaced.
 * Given its text now, `now`, the lines are all of it, the unchanged ones too, with the removed ones where they were. */
export function changeIn(file, start, end, indent = 0, edge = false, now = null) {
  const shown = [], gap = ['…', null, null, ''];
  let added = 0, removed = 0, kept = 0, last = null;
  for (const hunk of file.hunks) {
    for (const line of hunk) {
      const [kind, , at, text] = line;
      const inside = kind === '-' ? ((edge ? at >= start : at > start) && at <= end) || (at === end + 1 && text.trim() && indentOf(text) > indent) : at >= start && at <= end;
      if (!inside) continue;
      if (kind === '+') added++;
      else if (kind === '-') removed++;
      else kept++;
      if (last && last !== hunk && shown.length) shown.push(gap);
      last = hunk;
      shown.push(line);
    }
  }
  if (!added && !removed) return null;
  // Every line of it new, and nothing of it there before: code that was added.
  const status = added === end - start + 1 && !removed && !kept ? 'added' : 'modified';
  if (now && end - start + 1 + removed <= MOST_DIFF_LINES) {
    // The whole of it, as the diff of a pull request reads when every line around a change is unfolded.
    const before = new Map(), marked = new Map();
    for (const line of shown) {
      if (line[0] === '-') before.set(line[2], [...(before.get(line[2]) ?? []), line]);
      else if (line[0] !== '…') marked.set(line[2], line);
    }
    const whole = [];
    for (let at = start; at <= end + 1; at++) {
      whole.push(...(before.get(at) ?? []));
      if (at <= end) whole.push(marked.get(at) ?? [' ', null, at, now[at - 1] ?? '']);
    }
    return {status, added, removed, lines:whole, more:false};
  }
  return {status, added, removed, lines:shown.slice(0, MOST_DIFF_LINES), more:shown.length > MOST_DIFF_LINES};
}

// A definition, as a line of Python, JavaScript or TypeScript starts one; and a method in a class body.
const DEFINES = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:def|class|function\*?)\s+([\w$]+)|^\s*(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[\w$]+\s*=>)/;
const METHOD = /^\s+(?:(?:public|private|protected|static|async|override|get|set)\s+)*([\w$]+)\s*\([^)]*\)\s*(?::[^{]+)?\{\s*$/;
const NOT_NAMES = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'function', 'return', 'constructor']);
export function definedName(text) {
  const found = DEFINES.exec(text);
  if (found) return found[1] ?? found[2];
  const method = METHOD.exec(text)?.[1];
  return method && !NOT_NAMES.has(method) ? method : null;
}

/** Definitions removed from a file that it no longer has by that name: `[{name, line, lines}]`, `line` in the old file. */
export function removedFrom(file, now) {
  const still = new Set(now.map(definedName).filter(Boolean)), gone = [];
  for (const hunk of file.hunks) {
    for (let i = 0; i < hunk.length && gone.length < MOST_REMOVED; i++) {
      const [kind, old, , text] = hunk[i], name = kind === '-' && definedName(text);
      if (!name || still.has(name) || gone.some(g => g.name === name)) continue;
      // Its lines: the removed ones after it, up to the next removed definition no deeper than it.
      const base = indentOf(text), lines = [text];
      for (let j = i + 1; j < hunk.length && hunk[j][0] === '-'; j++) {
        const next = hunk[j][3];
        if (definedName(next) && next.trim() && indentOf(next) <= base) break;
        lines.push(next);
      }
      gone.push({name, line:old, lines:lines.slice(0, MOST_REMOVED_LINES), more:lines.length > MOST_REMOVED_LINES});
    }
  }
  return gone;
}

/** Compares a project with its main branch. `files` are the files whose changes are read line by line; every changed file is listed.
 * Gives `{ref, base, fetched, fetchError?, files: Map(path → parsed diff), changed: [{path, status}], more}`. */
export async function compareWithMain(root, files, {fetch = false, force = false} = {}) {
  const ref = await mainOf(root);
  if (!ref) throw Object.assign(Error('main 브랜치를 찾지 못했습니다. origin/main이나 main이 있는 Git 프로젝트인지 확인해 주세요.'), {code:'action_failed'});
  const remote = fetch ? await fetchMain(root, ref, force) : {fetched:false};
  const base = await git(root, ['merge-base', 'HEAD', ref]).then(text => text.trim()).catch(() => '') || (await git(root, ['rev-parse', ref])).trim();
  // --relative: a project in a folder of a larger repository names its files from that folder, and only those.
  const [names, untracked, text, branch, counts] = await Promise.all([
    git(root, ['diff', '--name-status', '-z', '-M', '--relative', base]),
    git(root, ['ls-files', '-z', '--others', '--exclude-standard']),
    files.length ? git(root, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '-U3', '-M', '--relative', base, '--', ...files]) : Promise.resolve(''),
    git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).then(text => text.trim(), () => ''),
    // How far the branch is behind main and ahead of it, in commits.
    git(root, ['rev-list', '--left-right', '--count', `${ref}...HEAD`]).then(text => text.trim().split(/\s+/).map(Number), () => [])
  ]);
  const changed = [], parts = names.split('\0');
  for (let i = 0; i < parts.length - 1;) {
    const status = parts[i][0];
    if (status === 'R' || status === 'C') { changed.push({path:parts[i + 2], old:parts[i + 1], status}); i += 3; }
    else { changed.push({path:parts[i + 1], status}); i += 2; }
  }
  for (const path of untracked.split('\0').filter(Boolean)) changed.push({path, status:'A'});
  const parsed = new Map(parseDiff(text).filter(f => f.path || f.old).map(f => [f.path ?? f.old, f]));
  // A new file Git does not know yet is all added.
  for (const path of files) if (!parsed.has(path) && changed.some(c => c.path === path && c.status === 'A')) parsed.set(path, {status:'A', path, old:null, hunks:[], binary:false});
  return {ref, base:base.slice(0, 10), branch:branch === 'HEAD' ? null : branch || null, behind:counts[0] ?? null, ahead:counts[1] ?? null, ...remote, files:parsed, changed:changed.slice(0, MOST_CHANGED_FILES), more:changed.length > MOST_CHANGED_FILES, total:changed.length};
}

/** The change in one node of a file, given the file's lines now. A file node is the whole file. */
export function nodeChange(entry, lines, node) {
  if (!entry) return null;
  if (entry.status === 'A') return {status:'added', added:lines?.length ?? 0, removed:0, lines:[], more:false, whole:true};
  if (!lines) return null;
  if (node.isFile) return changeIn(entry, 0, lines.length + 1);
  const span = codeSpan(lines, node.line, node.file, node.label);
  if (!span) return null;
  const indent = indentOf(lines[span.at - 1] ?? ''), change = changeIn(entry, span.start, span.end, indent, false, lines);
  if (change?.status !== 'added') return change;
  // All of its lines are new, but main had code by its name right there: it was rewritten, not added.
  const name = /[\w$]+/.exec(String(node.label ?? '').replace(/^\./, ''))?.[0];
  const rewritten = name && entry.hunks.some(hunk => hunk.some(([kind, , at, text]) => kind === '-' && at >= span.start && at <= span.end + 1 && definedName(text) === name));
  return rewritten ? changeIn(entry, span.start, span.end, indent, true, lines) : change;
}
