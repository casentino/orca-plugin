import {createHash} from 'node:crypto';
import {homedir} from 'node:os';
import path from 'node:path';
import {realpath} from 'node:fs/promises';

export function graphLocation(root) {
  const key = createHash('sha256').update(root).digest('hex').slice(0,16);
  const directory = path.join(homedir(), '.local', 'share', 'local-graph-studio',
    'projects', path.basename(root) + '-' + key);
  return {directory, file:path.join(directory, 'graphify-out', 'graph.json')};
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
