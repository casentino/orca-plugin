// Orca's workspaces as the MCP server sees them: through the `orca` command, since an agent's MCP
// server runs outside Orca's plugin host. Rows take the shape Orca's `workspace.list` gives the worker.
import {execFile} from 'node:child_process';
import {realpath} from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';

const exec = promisify(execFile);
const ORCA = ['orca', '/Applications/Orca.app/Contents/Resources/bin/orca'];

/** Runs `orca <args> --json` and gives its `result`. */
export async function runOrca(args) {
  let last;
  for (const command of ORCA) {
    try {
      const {stdout} = await exec(command, [...args, '--json'], {timeout:20_000, maxBuffer:32 * 1024 * 1024});
      const answer = JSON.parse(stdout);
      if (answer.ok === false) throw Error(answer.error?.message ?? 'orca failed');
      return answer.result;
    } catch (error) { last = error; if (error.code !== 'ENOENT') break; }
  }
  throw last;
}

export function createCliHost({cwd = process.cwd(), run = runOrca} = {}) {
  async function listWorkspaces() {
    try {
      const [{worktrees}, {repos}] = await Promise.all([run(['worktree', 'list']), run(['repo', 'list'])]);
      const repoName = new Map(repos.map(r => [r.id, r.displayName]));
      const rows = worktrees.filter(w => (!w.hostId || w.hostId === 'local') && !w.isArchived).map(w => ({
        id:w.id, kind:'worktree', name:w.displayName, project:repoName.get(w.repoId) ?? path.basename(w.path), projectId:w.repoId, path:w.path, branch:w.branch ?? null, hostId:'local'
      }));
      for (const r of repos) if (r.kind === 'folder') rows.push({id:r.id, kind:'folder', name:r.displayName, project:r.displayName, projectId:r.id, path:r.path, branch:null, hostId:'local'});
      return rows;
    } catch {
      // Without Orca the session's own folder is still a project.
      const root = await realpath(cwd);
      return [{id:root, kind:'folder', name:path.basename(root), project:path.basename(root), projectId:root, path:root, branch:null, hostId:'local'}];
    }
  }
  // The project the session works in: the one whose folder holds it most closely.
  async function focusedId() {
    const here = await realpath(cwd).catch(() => cwd);
    let best = null, length = -1;
    for (const w of await listWorkspaces()) {
      const root = await realpath(w.path).catch(() => null);
      if (root && (here === root || here.startsWith(root + path.sep)) && root.length > length) { best = w.id; length = root.length; }
    }
    return best;
  }
  return {listWorkspaces, focusedId};
}
