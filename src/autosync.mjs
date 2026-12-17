import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {access,readFile,stat,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';
import {graphLocation} from './location.mjs';

const run = promisify(execFile);
const CODE = /\.(py|pyi|ts|tsx|mts|cts|js|jsx|mjs|cjs|java|kt|kts|scala|go|rs|rb|php|c|h|cc|cpp|hpp|m|mm|cs|swift|dart|sql|tf|vue|svelte|sh)$/i;

/** Changes with the checked-out commit and with every edited, added or deleted code file. Null outside Git. */
export async function fingerprint(root) {
  const git = async (...args) => (await run('git', ['-C', root, ...args], {timeout:15_000, maxBuffer:32 * 1024 * 1024, env:{...process.env, GIT_OPTIONAL_LOCKS:'0'}})).stdout;
  let head, edited, added;
  try {
    // Against HEAD, not the index: staging an edit must not hide it.
    [head, edited, added] = await Promise.all([git('rev-parse', 'HEAD'), git('diff', '--name-only', '-z', '--relative', 'HEAD'), git('ls-files', '-z', '--others', '--exclude-standard')]);
  } catch { return null; }
  const hash = createHash('sha256').update(head);
  for (const file of [...new Set((edited + added).split('\0'))].filter(name => CODE.test(name)).sort()) {
    const info = await stat(path.join(root, file)).catch(() => null);
    hash.update(`\n${file}:${info ? `${info.mtimeMs}:${info.size}` : 'gone'}`);
  }
  return hash.digest('hex');
}

/** Runs one scan per project at a time, and by itself once edits have settled. */
export function createSyncer({scan, log = () => {}, look = fingerprint, every = 5000, now = Date.now}) {
  const running = new Map(), states = new Map();
  const state = root => { if (!states.has(root)) states.set(root, {looked:-Infinity, next:0, looking:false, seen:null, failed:null}); return states.get(root); };

  function sync(root, full = false, extra = undefined) {
    // Someone asking again while a scan runs wants its result, not a second scan.
    if (running.has(root) && !full && !extra) return running.get(root);
    const before = running.get(root) ?? Promise.resolve();
    const job = before.then(async () => {
      const started = now(), seen = await look(root), result = await scan(root, full, extra), own = state(root);
      if (result.ok && seen) await writeFile(graphLocation(root).synced, JSON.stringify({fingerprint:seen}) + '\n', {mode:0o600}).catch(() => {});
      own.failed = result.ok ? null : seen;
      // A slow project must not be scanned back to back while it is being edited.
      own.next = now() + 5 * (now() - started);
      return result;
    }).finally(() => { if (running.get(root) === job) running.delete(root); });
    running.set(root, job);
    return job;
  }
  async function check(root) {
    const own = state(root);
    if (own.looking || running.has(root) || now() - own.looked < every || now() < own.next) return;
    own.looking = true; own.looked = now();
    try {
      const {file, synced} = graphLocation(root);
      // The first scan of a project is the person's choice.
      if (!await access(file).then(() => true, () => false)) return;
      const seen = await look(root);
      if (!seen || seen === own.failed) return;
      const last = await readFile(synced, 'utf8').then(text => JSON.parse(text).fingerprint, () => null);
      if (seen === last) { own.seen = null; return; }
      // Wait until two looks agree, so a half-finished edit or checkout is not scanned.
      if (own.seen !== seen) { own.seen = seen; return; }
      own.seen = null;
      const result = await sync(root);
      log(result.ok ? `synced ${path.basename(root)} after changes` : `automatic sync: ${result.error}`);
    } catch (error) { log(`automatic sync: ${error.message}`); }
    finally { own.looking = false; }
  }
  return {sync, check, busy:() => running.size > 0};
}
