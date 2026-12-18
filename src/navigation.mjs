import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import path from 'node:path';
const directory=path.join(homedir(),'.local','state','local-graph-studio');
function destination(root){
  return path.join(directory,createHash('sha256').update(root).digest('hex')+'.json');
}
export async function publish(root,action){
  await mkdir(directory,{recursive:true,mode:0o700});
  const token=randomUUID(),target=destination(root),temporary=target+'.'+token;
  await writeFile(temporary,JSON.stringify({token,...action}),{mode:0o600,flag:'wx'});
  await rename(temporary,target);
}
export async function latest(root){
  try{return JSON.parse(await readFile(destination(root),'utf8'));}
  catch(error){if(error.code==='ENOENT')return null;throw error;}
}

// What an agent asks of the open panel, kept where the worker reads it on each poll. Every file
// carries `v`; one of another version is ignored.
const STATE = directory;
const APPROVAL_TTL_MS = 600_000, PANEL_SEEN_MS = 10_000, TOKEN = /^[\w-]{8,64}$/;
async function put(file, value) {
  await mkdir(path.dirname(file), {recursive:true, mode:0o700});
  const part = `${file}.${randomUUID()}`;
  await writeFile(part, JSON.stringify({v:1, ...value}), {mode:0o600, flag:'wx'});
  await rename(part, file);
}
async function get(file) {
  try { const value = JSON.parse(await readFile(file, 'utf8')); return value?.v === 1 ? value : null; }
  catch { return null; }
}
const approvalFile = (token, dir) => path.join(dir, 'approvals', `${token}.json`);

/** Shows a project in the sidebar panel: `project` is a folder's real path or a merged id. */
export async function postNavigation(payload, dir = STATE) {
  const token = randomUUID();
  await put(path.join(dir, 'navigation.json'), {...payload, token, at:Date.now()});
  return token;
}
export async function latestNavigation(dir = STATE) { return get(path.join(dir, 'navigation.json')); }

export async function requestApproval({what, project, detail}, dir = STATE) {
  const token = randomUUID();
  await put(approvalFile(token, dir), {token, at:Date.now(), what, project, detail, answer:null});
  return token;
}
export async function approvalState(token, now = Date.now(), dir = STATE) {
  if (!TOKEN.test(String(token))) return 'expired';
  const found = await get(approvalFile(token, dir));
  if (!found) return 'expired';
  if (found.answer) return found.answer;
  return now - found.at > APPROVAL_TTL_MS ? 'expired' : 'pending';
}
export async function pendingApprovals(now = Date.now(), dir = STATE) {
  const folder = path.join(dir, 'approvals'), pending = [];
  for (const name of await readdir(folder).catch(() => [])) {
    if (!name.endsWith('.json')) continue;
    const found = await get(path.join(folder, name));
    // Answered ones are kept a while for the caller to read; anything old goes.
    if (!found || now - found.at > APPROVAL_TTL_MS) { await rm(path.join(folder, name), {force:true}); continue; }
    if (!found.answer) pending.push({token:found.token, what:found.what, project:found.project, detail:found.detail, at:found.at});
  }
  return pending.sort((a, b) => a.at - b.at);
}
export async function answerApproval(token, allow, dir = STATE) {
  if (await approvalState(token, Date.now(), dir) !== 'pending') return false;
  const found = await get(approvalFile(token, dir));
  await put(approvalFile(token, dir), {...found, answer:allow === true ? 'allowed' : 'denied'});
  return true;
}

export async function beat(dir = STATE) { await put(path.join(dir, 'panel.json'), {at:Date.now()}); }
export async function panelSeen(now = Date.now(), dir = STATE) {
  const found = await get(path.join(dir, 'panel.json'));
  return Boolean(found && now - found.at <= PANEL_SEEN_MS);
}
