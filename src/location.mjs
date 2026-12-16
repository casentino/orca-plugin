import {createHash} from 'node:crypto';
import {homedir} from 'node:os';
import path from 'node:path';
import {realpath} from 'node:fs/promises';

const home = path.join(homedir(), '.local', 'share', 'local-graph-studio');
/** Copies of the scripts Orca and agents run, at a path that stays the same across updates. */
export const APP_FOLDER = path.join(home, 'app');
/** One small file per project, each opened as a tab. Orca lists this folder as a workspace. */
export const TAB_FOLDER = path.join(home, 'Graph Studio');

/** Sets of projects shown as one graph, newest first. */
export const MERGED_FILE = path.join(home, 'merged.json');

export function graphLocation(root) {
  const key = createHash('sha256').update(root).digest('hex').slice(0,16);
  const directory = path.join(home, 'projects', path.basename(root) + '-' + key);
  return {directory, file:path.join(directory, 'graphify-out', 'graph.json'), backend:path.join(directory, 'graphify-out', 'backend.json'), synced:path.join(directory, 'synced.json')};
}

export async function readableGraph(root) {
  const location = graphLocation(root);
  try {
    return await realpath(location.file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const legacy = await realpath(path.join(root,'graphify-out','graph.json'));
  if (!legacy.startsWith(root+path.sep)) throw Error('Project graph points outside workspace');
  return legacy;
}
