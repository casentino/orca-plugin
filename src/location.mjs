import {createHash} from 'node:crypto';
import {homedir} from 'node:os';
import path from 'node:path';
import {realpath} from 'node:fs/promises';

/** Everything this plugin keeps. */
export const home = path.join(homedir(), '.local', 'share', 'local-graph-studio');
/** Copies of the scripts Orca and agents run, at a path that stays the same across updates. */
export const APP_FOLDER = path.join(home, 'app');
/** One small file per project, each opened as a tab. Orca lists this folder as a workspace. */
export const TAB_FOLDER = path.join(home, 'Graph Studio');

/** Sets of projects shown as one graph, newest first. */
export const MERGED_FILE = path.join(home, 'merged.json');
/** The structure of the local databases that were read, shared by every project. */
export const SCHEMA_FILE = path.join(home, 'databases.json');

/** Views the person saved, from every project and merged set alike. */
export const SAVED_FOLDER = path.join(home, 'saved');
export const NOTES_FOLDER = path.join(home, 'notes');

/** What the Tools panel reads and exports for a set of merged projects. */
export const mergedView = id => path.join(home, 'merged', createHash('sha256').update(id).digest('hex').slice(0,16), 'merged');

export function graphLocation(root) {
  const key = createHash('sha256').update(root).digest('hex').slice(0,16);
  const directory = path.join(home, 'projects', path.basename(root) + '-' + key);
  return {directory, file:path.join(directory, 'graphify-out', 'graph.json'), backend:path.join(directory, 'graphify-out', 'backend.json'), features:path.join(directory, 'features.json'), web:path.join(directory, 'web.json'), synced:path.join(directory, 'synced.json'), names:path.join(directory, 'names.json'), tables:path.join(directory, 'tables-map.json'), view:path.join(directory, 'view', path.basename(root))};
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
