import {chmod,copyFile,mkdir,readdir,rename,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {APP_FOLDER} from './location.mjs';

// An installed plugin moves to a new folder with each version, but the right-click menu and the
// MCP server need one lasting path. Runs each time the worker starts, so updates reach the copies.
export async function installApp(version, to = APP_FOLDER) {
  const from = path.dirname(fileURLToPath(import.meta.url));
  await mkdir(to, {recursive:true, mode:0o700});
  const names = (await readdir(from)).filter(name => name.endsWith('.mjs') || name.endsWith('.py') || name === 'open-graph');
  for (const name of names) {
    const part = path.join(to, `.${name}.${process.pid}`);
    await copyFile(path.join(from, name), part);
    if (name === 'open-graph') await chmod(part, 0o755);
    await rename(part, path.join(to, name));
  }
  await writeFile(path.join(to, 'version.json'), JSON.stringify({version}) + '\n', {mode:0o600});
}
