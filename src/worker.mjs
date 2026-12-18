import {readFileSync} from 'node:fs';
import path from 'node:path';
import {MERGED,createStudio} from './core.mjs';
import {home} from './location.mjs';
import {installApp} from './install.mjs';
import {latest} from './navigation.mjs';
import {createUpdater} from './update.mjs';
import {openWindow} from './window.mjs';

const VERSION = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')).version;
const AGENTS = new Set(['claude','cursor','antigravity','codex']);

function fail(message, code = 'action_failed') { return Object.assign(Error(message), {code}); }

export default function activate(orca) {
  installApp(VERSION).catch(error => orca.log(`copying the helper scripts failed: ${error.message}`));
  const studio = createStudio({
    host:{
      listWorkspaces:async () => (await orca.host.call('workspace.list', {})).workspaces,
      focusedId:async () => (await orca.host.call('workspace.readContext', {}))?.workspaceId ?? null
    },
    log:line => orca.log(line)
  });
  const {resolve, members, focusedId, graphFile, syncer} = studio;
  const handle = (name, handler) => orca.panels.handle(name, async input => JSON.parse(JSON.stringify(await handler(input ?? {}) ?? null)));
  for (const [name, handler] of Object.entries(studio.handlers)) handle(name, handler);

  // An update stops this worker, so it waits for scans and tools to finish.
  const updater = createUpdater({folder:home, version:VERSION, busy:studio.busy});
  handle('studio.update', async ({check, auto}) => {
    if (typeof auto === 'boolean') await updater.setAuto(auto);
    if (check === true) await updater.check(true);
    return updater.state();
  });


  async function agents(workspaceId) {
    const list = [];
    for (const {id} of await members(workspaceId)) list.push(...(await orca.host.call('agents.list', {workspaceId:id})).agents);
    const order = {done:0, working:1, waiting:2, blocked:3};
    return list.filter(a => a.terminalId && a.agent).sort((a, b) => order[a.state] - order[b.state]);
  }
  const agentLabel = a => `${a.agent} — ${a.title || a.terminalId.slice(0, 13)} (${a.state === 'done' ? 'idle' : a.state})`;
  // Agents only: a context packet sent to a plain shell would run as commands.
  handle('chat.targets', async ({workspaceId}) => (await agents(workspaceId)).map(a => ({id:a.terminalId, label:agentLabel(a), kind:'agent', agent:a.agent, state:a.state})));
  handle('chat.send', async ({workspaceId, targetId, text, enter}) => {
    const list = await agents(workspaceId), target = targetId ? list.find(a => a.terminalId === targetId) : list[0];
    const refuse = error => ({ok:false, delivery:'terminal', error});
    if (!target) return refuse(targetId ? 'That agent has closed. Pick another one.' : 'No agent is open in this workspace. Use Ask New Agent.');
    // Enter would answer whatever the agent is asking the person.
    if (target.state === 'blocked' || target.state === 'waiting') return refuse(`${target.agent} is waiting for your answer. Reply to it first.`);
    // One line, because a newline in a terminal submits the draft early.
    const line = String(text).replace(/\s*[\r\n]+\s*/g, ' ').replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').slice(0, 14000);
    const {accepted} = await orca.host.call('terminal.sendText', {terminalId:target.terminalId, text:line, enter:enter === true});
    return accepted ? {ok:true, delivery:'terminal', targetLabel:agentLabel(target)} : refuse('The terminal did not accept the text');
  });
  handle('agent.launch', async ({workspaceId, agent, prompt}) => {
    if (!AGENTS.has(agent)) throw fail('Unknown agent', 'invalid_params');
    const {terminalId} = await orca.host.call('agent.launch', {workspaceId:(await members(workspaceId))[0].id, agent, prompt:String(prompt).slice(0, 14000)});
    return {ok:true, terminalId};
  });
  handle('editor.open', async ({workspaceId, sourceFile, line}) => {
    const found = await studio.handlers['editor.resolve']({workspaceId, sourceFile});
    await orca.host.call('editor.open', found);
    return {opened:true, note:`Opened ${sourceFile}${line ? ` — go to line ${line}` : ''}`};
  });


  handle('studio.openWindow', async ({workspaceId}) => {
    if (workspaceId?.startsWith(MERGED)) await openWindow(workspaceId, (await members(workspaceId)).map(w => path.basename(w.root)).join(' + '));
    else await openWindow((await resolve(workspaceId)).root);
    return {opened:true};
  });
  orca.commands.register('graph-studio.open-window', async () => {
    await openWindow((await resolve(null)).root);
    return 'Opened Graph Studio in a new window';
  });

  // What the open panel checks for: another focused workspace, a rebuilt graph, or an MCP request.
  handle('studio.poll', async ({workspaceId}) => {
    updater.tick().catch(error => orca.log(`update check: ${error.message}`));
    const focused = await focusedId();
    if (!workspaceId || workspaceId.startsWith('document:')) return {focused, modified:null, navigation:null};
    const list = await members(workspaceId);
    // Only what someone is looking at is kept up to date, and never while this request waits.
    for (const w of list) syncer.check(w.root);
    if (workspaceId.startsWith(MERGED)) {
      const times = await Promise.all(list.map(async w => (await graphFile(w.root))?.modified ?? 0));
      return {focused, modified:times.reduce((sum, time) => sum + time, 0), navigation:null};
    }
    const {root} = list[0], action = await latest(root);
    let navigation = null;
    if (action?.ids?.length) {
      const ids = action.ids, note = 'Shown by your agent';
      navigation = {token:action.token, payload:
        action.name === 'graphify_show_path' ? {workspaceId, lens:'dag', dagMode:'path', nodeId:ids[0], targetNodeId:ids.at(-1), note} :
        action.name === 'graphify_show_community' ? {workspaceId, lens:'dag', dagMode:'community', communityId:String(action.community), note} :
        {workspaceId, lens:'flow', nodeId:ids[0], note}};
    }
    return {focused, modified:(await graphFile(root))?.modified ?? null, navigation};
  });
}
