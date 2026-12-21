import {readFileSync} from 'node:fs';
import {mkdir,realpath,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {MERGED,createStudio} from './core.mjs';
import {home} from './location.mjs';
import {installApp} from './install.mjs';
import {answerApproval,beat,latest,latestNavigation,pendingApprovals} from './navigation.mjs';
import {createUpdater} from './update.mjs';
import {openFile as openByCommand, openWindow} from './window.mjs';

const VERSION = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')).version;
const AGENTS = new Set(['claude','cursor','antigravity','codex']);

function fail(message, code = 'action_failed') { return Object.assign(Error(message), {code}); }

/** `stateDirectory` and `openFile` are for tests: where agents' requests are read from, and how a file is opened. */
export default function activate(orca, {stateDirectory, openFile = openByCommand} = {}) {
  installApp(VERSION).catch(error => orca.log(`copying the helper scripts failed: ${error.message}`));
  const studio = createStudio({
    host:{
      listWorkspaces:async () => (await orca.host.call('workspace.list', {})).workspaces,
      focusedId:async () => (await orca.host.call('workspace.readContext', {}))?.workspaceId ?? null
    },
    log:line => orca.log(line)
  });
  const {resolve, members, localWorkspaces, focusedId, graphFile, syncer} = studio;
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
  // Orca takes at most 4096 characters typed into a terminal or given as a first prompt.
  const MAX_TYPED = 3800;
  async function fitted(text) {
    const whole = String(text);
    if (whole.length <= MAX_TYPED) return whole;
    const folder = path.join(home, 'asks'), file = path.join(folder, `${new Date().toISOString().replace(/[:.]/g, '-')}.md`);
    await mkdir(folder, {recursive:true, mode:0o700});
    await writeFile(file, whole, {mode:0o600});
    return `Graph Studio가 정리한 코드 문맥이 길어 파일로 남겼습니다. 이 파일을 읽고 그 안의 요청대로 답해 주세요: ${file}`;
  }
  handle('chat.send', async ({workspaceId, targetId, text, enter}) => {
    const target = targetId ? await askedAgent(workspaceId, targetId) : (await agents(workspaceId))[0];
    const refuse = error => ({ok:false, delivery:'terminal', error});
    if (!target) return refuse(targetId ? 'That agent has closed. Pick another one.' : 'No agent is open in this workspace. Use Ask New Agent.');
    // Enter would answer whatever the agent is asking the person.
    if (target.state === 'blocked' || target.state === 'waiting') return refuse(`${target.agent} is waiting for your answer. Reply to it first.`);
    // One line, because a newline in a terminal submits the draft early.
    const line = (await fitted(text)).replace(/\s*[\r\n]+\s*/g, ' ').replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
    const {accepted} = await orca.host.call('terminal.sendText', {terminalId:target.terminalId, text:line, enter:enter === true});
    return accepted ? {ok:true, delivery:'terminal', targetLabel:agentLabel(target), terminalId:target.terminalId, agent:target.agent} : refuse('The terminal did not accept the text');
  });
  // Terminals of agents this worker started: they answer before agents.list knows them.
  const launched = new Map();
  handle('agent.launch', async ({workspaceId, agent, prompt}) => {
    if (!AGENTS.has(agent)) throw fail('Unknown agent', 'invalid_params');
    const {terminalId} = await orca.host.call('agent.launch', {workspaceId:(await members(workspaceId))[0].id, agent, prompt:await fitted(prompt)});
    launched.set(terminalId, agent);
    return {ok:true, terminalId};
  });
  // The answer window reads only agents' terminals, never a shell the person typed in.
  async function askedAgent(workspaceId, terminalId) {
    const found = (await agents(workspaceId).catch(() => [])).find(a => a.terminalId === terminalId);
    if (found) return found;
    return launched.has(terminalId) ? {terminalId, agent:launched.get(terminalId), state:'working'} : null;
  }
  handle('chat.read', async ({workspaceId, terminalId, maxLines}) => {
    const asked = await askedAgent(workspaceId, terminalId);
    if (!asked) return {ok:false, reason:'closed', error:'그 에이전트가 닫혔습니다.'};
    const lines = Math.min(Math.max(Number(maxLines) || 120, 10), 400);
    try {
      const read = await orca.host.call('terminal.read', {terminalId, maxLines:lines});
      return {ok:true, lines:read.lines, state:asked.state, agent:asked.agent};
    } catch (error) {
      // terminal:read is asked for in 0.34.0; until the person approves it, the window offers the terminal instead.
      if (['capability_denied', 'consent_required', 'not_permitted'].includes(error?.code)) return {ok:false, reason:'permission', error:'터미널 읽기 권한이 아직 승인되지 않았습니다.', state:asked.state};
      return {ok:false, reason:'failed', error:error?.message ?? String(error), state:asked.state};
    }
  });
  handle('chat.focus', async ({workspaceId, terminalId}) => {
    if (!(await askedAgent(workspaceId, terminalId))) return {ok:false, error:'그 에이전트가 닫혔습니다.'};
    const {focused} = await orca.host.call('terminal.focus', {terminalId});
    return {ok:focused !== false};
  });
  handle('editor.open', async ({workspaceId, sourceFile, line}) => {
    const {worktree, ...found} = await studio.handlers['editor.resolve']({workspaceId, sourceFile});
    // The orca command opens the tab in the window and goes to the line; the host call does neither when the studio has a window of its own.
    try {
      await openFile(found.path, worktree, Number(line) || undefined);
      return {opened:true, note:`Opened ${sourceFile}${line ? `:${line}` : ''}`};
    } catch (error) { orca.log(`orca file open failed, trying the editor: ${error.message}`); }
    // The tab opens in the file's own project: show that project first, or the tab is out of sight (merged views, another window).
    const shown = await orca.host.call('workspace.readContext', {}).then(c => c?.workspaceId, () => null);
    if (shown !== found.workspaceId) await orca.host.call('workspace.open', {workspaceId:found.workspaceId}).catch(() => {});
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
  // The newest thing an agent asked to show, named by the panel's own workspace id.
  async function agentRequest() {
    const asked = await latestNavigation(stateDirectory);
    if (!asked?.project) return null;
    let id = null;
    if (asked.project.startsWith(MERGED)) id = asked.project;
    else for (const w of await localWorkspaces()) if (await realpath(w.path).catch(() => null) === asked.project) { id = w.id; break; }
    if (!id) return null;
    const {token, project, v, at, ...shown} = asked;
    return {token, at, payload:{...shown, workspaceId:id, note:shown.note ?? 'Shown by your agent'}};
  }
  handle('approvals.answer', async ({token, allow}) => ({ok:await answerApproval(String(token), allow === true, stateDirectory)}));
  // `agents` is set by the sidebar panel only: tabs keep their own project and show no approvals.
  handle('studio.poll', async ({workspaceId, agents}) => {
    updater.tick().catch(error => orca.log(`update check: ${error.message}`));
    const focused = await focusedId(), asked = agents === true ? {
      request:await agentRequest().catch(() => null),
      approvals:(await pendingApprovals(undefined, stateDirectory).catch(() => [])).map(({token, what, project, detail}) => ({token, what, project, detail}))
    } : {request:null, approvals:[]};
    if (agents === true) await beat(stateDirectory).catch(() => {});
    // A project closed in Orca must not keep an agent's request from the panel.
    const answer = await poll(workspaceId, focused).catch(error => { if (!asked.request && !asked.approvals.length) throw error; return {focused, modified:null, navigation:null}; });
    return {...answer, ...asked};
  });
  async function poll(workspaceId, focused) {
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
  }
}
