// Keeps an installed copy of this plugin up to date. Orca updates only what came from a catalog by
// itself, so this asks Orca's own command to do it: Orca still checks access and keeps the running
// version when the new one wants more.
import {execFile,spawn} from 'node:child_process';
import {mkdir,readFile,rename,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {APP_FOLDER} from './location.mjs';
import {orcaCommand} from './window.mjs';

export const PLUGIN = 'casentino.graph-studio';
const EVERY_MS = 3_600_000, LOOK_MS = 60_000, GIVE_UP_MS = 300_000;

const read = file => readFile(file, 'utf8').then(JSON.parse, () => ({}));
async function save(file, value) {
  await mkdir(path.dirname(file), {recursive:true, mode:0o700});
  const part = `${file}.${process.pid}.part`;
  await writeFile(part, JSON.stringify(value) + '\n', {mode:0o600});
  await rename(part, file);
}
const files = folder => ({settings:path.join(folder, 'update.json'), result:path.join(folder, 'update-result.json')});

async function orca(...args) {
  const {ELECTRON_RUN_AS_NODE, ...env} = process.env;
  const command = await orcaCommand();
  return new Promise(done => execFile(command, [...args, '--json'], {env, timeout:GIVE_UP_MS, maxBuffer:32 * 1024 * 1024}, (error, stdout, stderr) => {
    try { done(JSON.parse(stdout)); }
    catch { done({ok:false, error:{code:'failed', message:(stderr || error?.message || 'Orca did not answer').trim().slice(0, 500)}}); }
  }));
}

/** One check: `current`, `updated`, `approval`, `pinned` (to one commit), `skipped` (not a Git install) or `failed`. */
export async function updateOnce(ask = orca) {
  const find = async () => {
    const answer = await ask('plugin', 'list');
    if (!answer.ok) throw Error(answer.error?.message ?? 'Orca did not answer');
    return answer.result.plugins.find(p => p.pluginKey === PLUGIN);
  };
  try {
    const before = await find();
    // A folder under development is whatever its author has on disk.
    if (!before || before.isDev || before.source?.kind !== 'git') return {status:'skipped'};
    const answer = await ask('plugin', 'update', PLUGIN);
    if (!answer.ok) {
      const approval = /^approval_/.test(answer.error?.code ?? '');
      return {status:approval ? 'approval' : 'failed', code:answer.error?.code ?? null, message:String(answer.error?.message ?? '').slice(0, 500)};
    }
    if (answer.result?.status === 'pinned') return {status:'pinned'};
    const after = await find();
    return {status:after?.source?.resolvedCommit === before.source.resolvedCommit ? 'current' : 'updated', from:before.version, version:after?.version ?? null};
  } catch (error) { return {status:'failed', code:null, message:error.message.slice(0, 500)}; }
}

// Orca stops this plugin's worker while it swaps the files, so the check runs on its own.
function launch(folder) {
  const child = spawn(process.execPath, [path.join(APP_FOLDER, 'update.mjs'), folder], {detached:true, stdio:'ignore', env:{...process.env, ELECTRON_RUN_AS_NODE:'1'}});
  child.on('error', () => {});
  child.unref();
}

export function createUpdater({folder, version, busy = () => false, start = launch, now = Date.now}) {
  const {settings, result} = files(folder);
  // The helper scripts are copied as the worker starts; the first look gives that a moment.
  let looked = now() - LOOK_MS + 15_000;
  async function check(force = false) {
    const own = await read(settings), last = own.checkedAt ?? 0;
    // A clock that was set back must not stop the checks for good.
    const due = now() - last >= EVERY_MS || last > now();
    if (!force && (own.auto === false || !due || busy())) return false;
    if (force && now() - last < 5000) return false;
    await save(settings, {...own, checkedAt:now()});
    start(folder);
    return true;
  }
  return {
    check,
    /** Called every few seconds by open panels; looks at the clock file once a minute. */
    async tick() {
      if (now() - looked < LOOK_MS) return;
      looked = now();
      await check();
    },
    async state() {
      const own = await read(settings), last = await read(result);
      const done = (last.at ?? 0) >= (own.checkedAt ?? 0);
      const checking = Boolean(own.checkedAt) && !done && now() - own.checkedAt < GIVE_UP_MS;
      // Once the new version runs, the old one's request for approval is settled.
      const {status = null, code = null, message = null} = last.by && last.by !== version && last.status === 'approval' ? {} : last;
      return {version, auto:own.auto !== false, checkedAt:own.checkedAt ?? null, checking, status, code, message};
    },
    async setAuto(auto) { await save(settings, {...await read(settings), auto}); }
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {result} = files(process.argv[2]), by = (await read(path.join(APP_FOLDER, 'version.json'))).version ?? null;
  await save(result, {...await updateOnce(), at:Date.now(), by});
}
