import {execFile} from 'node:child_process';
import {access,mkdir,readFile,readdir,realpath,writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';
import {pathToFileURL} from 'node:url';
import {TAB_FOLDER} from './location.mjs';

const run = promisify(execFile);

export async function orcaCommand() {
  const bundled = /^(.*?\.app\/Contents)\//.exec(process.execPath)?.[1];
  const folders = [process.env.ORCA_CLI_BIN_DIR, bundled && path.join(bundled, 'Resources', 'bin'), '/Applications/Orca.app/Contents/Resources/bin', '/usr/local/bin'];
  for (const folder of folders.filter(Boolean)) {
    const file = path.join(folder, 'orca');
    try { await access(file); return file; } catch { /* try the next place */ }
  }
  throw Error('The orca command was not found');
}
/** Opens a file as a tab of its worktree, at its line, and brings Orca's window to it. */
export async function openFile(file, worktree, line) {
  await cli('file', 'open', file, '--worktree', `path:${worktree}`, ...(line ? ['--line', String(line)] : []), '--focus');
}
async function cli(...args) {
  const {ELECTRON_RUN_AS_NODE, ...env} = process.env;
  try { return JSON.parse((await run(await orcaCommand(), [...args, '--json'], {env, timeout:30_000, maxBuffer:32 * 1024 * 1024})).stdout).result; }
  catch (error) {
    let message;
    try { message = JSON.parse(error.stdout).error.message; } catch { message = error.message; }
    throw Object.assign(Error(`Could not open the window: ${message}`), {code:'action_failed'});
  }
}

// Named after the project, because Orca shows the file name on the tab.
export async function tabFile(root, name, folder = TAB_FOLDER) {
  const base = name.replace(/[^\p{L}\p{N} ._()+-]+/gu, '-').slice(0, 120);
  await mkdir(folder, {recursive:true, mode:0o700});
  for (let n = 1; ; n += 1) {
    const file = path.join(folder, `${base}${n > 1 ? ` ${n}` : ''}.graphstudio`);
    let other;
    try { other = JSON.parse(await readFile(file, 'utf8')).path; } catch { /* new or unreadable: take it */ }
    if (other && other !== root) continue;
    await writeFile(file, JSON.stringify({path:root}) + '\n', {mode:0o600});
    return file;
  }
}
// Orca gives no way to ask for an editor tab's id, so read it, read-only, from its saved layout.
async function tabId(file) {
  const profiles = path.join(process.env.ORCA_USER_DATA_PATH || path.join(homedir(), 'Library', 'Application Support', 'orca'), 'profiles');
  for (const profile of await readdir(profiles).catch(() => [])) {
    const {stdout} = await run('/usr/bin/sqlite3', ['-readonly', '-json', path.join(profiles, profile, 'profile-state.db'),
      `select payload from profile_state_document_parts where domain='workspaceSession' and part_key like '["unifiedTabs",%'`],
    {timeout:5000, maxBuffer:32 * 1024 * 1024}).catch(() => ({stdout:''}));
    for (const {payload} of JSON.parse(stdout || '[]')) {
      // Saved as the path, or as `editor:<workspace>:<host>:<path>` with each part URI-encoded.
      const tab = [JSON.parse(payload)].flat().find(t => t?.entityId === file || t?.entityId?.endsWith(`:${encodeURIComponent(file)}`));
      if (tab) return tab.id;
    }
  }
  return null;
}

// Orca has no plugin API for windows, so its own CLI moves the project's tab into one.
// Later projects join the window that is already open.
async function show(folder, name) {
  // A merged view has a name and no folder of its own.
  const root = name ? folder : await realpath(folder);
  // Asked from the window itself (its tabs' folder is the focused workspace): just bring it forward.
  if (!name && root === await realpath(TAB_FOLDER).catch(() => null)) {
    const {windows} = await cli('window', 'list');
    const open = windows.find(w => w.kind === 'tab' && w.claims.some(c => c.workspaceKey?.endsWith(`::${TAB_FOLDER}`)))?.windowKey;
    if (open) return void await cli('window', 'focus', open);
    throw Object.assign(Error('Pick a project in Orca first, then open Graph Studio'), {code:'action_failed'});
  }
  const {worktrees} = await cli('worktree', 'list'), {repos} = await cli('repo', 'list');
  let found = null;
  if (!name) {
    for (const w of worktrees) {
      if (w.hostId === 'local' && await realpath(w.path).catch(() => null) === root) { found = w; break; }
    }
    if (!found) throw Object.assign(Error('That folder is not a workspace on this computer'), {code:'action_failed'});
    const project = repos.find(r => r.id === found.repoId)?.displayName || path.basename(root), branch = found.branch?.replace(/^refs\/heads\//, '');
    name = branch ? `${project} (${branch})` : project;
  }
  const file = await tabFile(root, name);

  if (!worktrees.some(w => w.hostId === 'local' && w.path === TAB_FOLDER)) await cli('repo', 'add', '--path', TAB_FOLDER, '--kind', 'folder');
  const openFile = ['file', 'open', file, '--worktree', `path:${TAB_FOLDER}`];
  await cli(...openFile);
  const {windows} = await cli('window', 'list');
  const open = windows.find(w => w.kind === 'tab' && w.claims.some(c => c.workspaceKey?.endsWith(`::${TAB_FOLDER}`)))?.windowKey;
  // The saved layout lags the open tab a little, and may still hold a closed tab's id.
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const tab = await tabId(file);
    const moved = tab && await cli('tab', 'move', '--tab', tab, ...(open ? ['--window', open] : ['--new-window'])).catch(() => null);
    if (moved) {
      // A tab that joins a window stays behind the one on screen until its file is opened with focus.
      await cli(...openFile, '--focus');
      await cli('window', 'focus', moved.windowKey);
      return;
    }
    await new Promise(done => setTimeout(done, 300));
  }
  // The tab was not in the saved layout: show its whole workspace in a window instead.
  const {windowKey} = await cli('open', '--new-window', '--worktree', `path:${TAB_FOLDER}`);
  await cli('window', 'focus', windowKey);
}
// Two requests at once would each make a window.
let last = Promise.resolve();
export function openWindow(folder, name) {
  last = last.catch(() => {}).then(() => show(folder, name));
  return last;
}

if (process.argv[1] && import.meta.url === pathToFileURL(await realpath(process.argv[1]).catch(() => '/')).href) {
  await openWindow(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1; });
}
