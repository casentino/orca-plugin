// One holder at a time across processes: the Orca worker and each agent's MCP server may scan
// the same project, and two graphify runs must never write one graph at once.
import {readFile,rm,writeFile} from 'node:fs/promises';

const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };
const later = ms => new Promise(done => setTimeout(done, ms));

export async function withLock(file, fn, {staleMs = 1_200_000, pollMs = 500} = {}) {
  for (;;) {
    try { await writeFile(file, JSON.stringify({pid:process.pid, at:Date.now()}), {flag:'wx', mode:0o600}); break; }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    let held = null;
    try { held = JSON.parse(await readFile(file, 'utf8')); } catch { /* being written, or just removed */ }
    if (held && (!alive(held.pid) || Date.now() - held.at > staleMs)) await rm(file, {force:true});
    else await later(pollMs);
  }
  try { return await fn(); }
  finally { await rm(file, {force:true}); }
}
