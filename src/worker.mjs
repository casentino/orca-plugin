import {execFile} from 'node:child_process';
import {mkdir,open,readFile,readdir,realpath,stat} from 'node:fs/promises';
import {homedir} from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';
import {createEngine} from './engine.mjs';
import {TAB_FOLDER,graphLocation,readableGraph} from './location.mjs';
import {installApp} from './install.mjs';
import {latest} from './navigation.mjs';
import {openWindow} from './window.mjs';

const run = promisify(execFile);
const MAX_GRAPH_BYTES = 200_000_000, MAX_DOCUMENT_CHARS = 60_000_000;
const AGENTS = new Set(['claude','cursor','antigravity','codex']);
// Panels give up on a request at two minutes; answer before that and let the scan go on.
const SCAN_REPLY_MS = 100_000, SCAN_LIMIT_MS = 1_200_000;
const PATHS = [path.join(homedir(),'.local','bin'),'/opt/homebrew/bin','/usr/local/bin'];

function fail(message, code = 'action_failed') { return Object.assign(Error(message), {code}); }
function remember(map, key, value, most) {
  map.delete(key); map.set(key, value);
  while (map.size > most) map.delete(map.keys().next().value);
  return value;
}
// Only what a local scan needs: no API keys or tokens from Orca's environment.
function scanEnvironment() {
  const {HOME, USER, LANG, LC_ALL, TMPDIR, PATH = ''} = process.env;
  const env = {HOME, USER, LANG, LC_ALL, TMPDIR, PATH:[...PATHS, PATH].filter(Boolean).join(path.delimiter), PYTHONUTF8:'1'};
  return Object.fromEntries(Object.entries(env).filter(([, value]) => value));
}
async function readGraphText(file) {
  const handle = await open(file, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw fail('graph.json is not a regular file');
    if (info.size > MAX_GRAPH_BYTES) throw fail('graph.json is larger than 200 MB');
    return await handle.readFile('utf8');
  } finally { await handle.close(); }
}

export default function activate(orca) {
  installApp().catch(error => orca.log(`copying the helper scripts failed: ${error.message}`));
  const engines = new Map(), documents = new Map(), scans = new Map();

  const isTabFolder = w => path.resolve(w.path) === TAB_FOLDER;
  async function listed() {
    const {workspaces} = await orca.host.call('workspace.list', {});
    return workspaces.filter(w => !w.hostId || w.hostId === 'local');
  }
  async function localWorkspaces() { return (await listed()).filter(w => !isTabFolder(w)); }
  // The tab's own folder has no code, so focusing it means no project is focused.
  async function focusedId() {
    const id = (await orca.host.call('workspace.readContext', {}))?.workspaceId ?? null;
    return id && (await listed()).some(w => w.id === id && isTabFolder(w)) ? null : id;
  }
  // While only the tabs' folder is focused, show the project whose tab was opened last.
  async function openedFrom() {
    let newest = {at:0, root:null};
    for (const name of await readdir(TAB_FOLDER).catch(() => [])) {
      if (!name.endsWith('.graphstudio')) continue;
      try {
        const file = path.join(TAB_FOLDER, name), at = (await stat(file)).mtimeMs;
        if (at > newest.at) newest = {at, root:JSON.parse(await readFile(file, 'utf8')).path};
      } catch { /* not one of ours */ }
    }
    for (const w of newest.root ? await localWorkspaces() : []) {
      if (await realpath(w.path).catch(() => null) === newest.root) return w.id;
    }
    return null;
  }
  // Every id from a panel is looked up in Orca's own list; a path never comes from the panel.
  async function resolve(id) {
    const wanted = id && !documents.has(id) ? id : await focusedId() ?? await openedFrom();
    if (!wanted) throw fail('Open a local workspace first');
    const workspace = (await localWorkspaces()).find(w => w.id === wanted);
    if (!workspace) throw fail('Only workspaces on this computer are supported');
    return {id:workspace.id, name:title(workspace), root:await realpath(workspace.path)};
  }
  function title(w) {
    const name = w.project || w.name;
    return w.branch ? `${name} (${w.branch.replace(/^refs\/heads\//, '')})` : name;
  }
  async function graphFile(root) {
    try { const file = await readableGraph(root); return {file, modified:(await stat(file)).mtimeMs}; }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  async function engineFor(root) {
    const found = await graphFile(root);
    if (!found) return null;
    const cached = engines.get(root);
    if (cached?.file === found.file && cached.modified === found.modified) return remember(engines, root, cached, 3);
    let labels = {};
    try { labels = JSON.parse(await readFile(path.join(path.dirname(found.file), '.graphify_labels.json'), 'utf8')) ?? {}; } catch { /* names are optional */ }
    let raw;
    try { raw = JSON.parse(await readGraphText(found.file)); }
    catch (error) { throw error instanceof SyntaxError ? fail('graph.json is not valid JSON. Run Scan to rebuild it.') : error; }
    return remember(engines, root, {...found, engine:createEngine(raw, {labels})}, 3);
  }
  async function engineOf(id) {
    if (id?.startsWith('document:')) {
      const document = documents.get(id);
      if (!document?.engine) throw fail('document_expired', 'unavailable');
      return {engine:document.engine, name:'graph.json'};
    }
    const workspace = await resolve(id), loaded = await engineFor(workspace.root);
    if (!loaded) throw fail('No graph for this workspace yet. Run Scan first.');
    return {engine:loaded.engine, name:workspace.name};
  }
  async function head(root) {
    try { return (await run('git', ['-C', root, 'rev-parse', 'HEAD'], {timeout:5000})).stdout.trim() || null; }
    catch { return null; }
  }
  const EMPTY = {
    stats:{nodes:0,links:0,communities:0,files:0,extractedLinks:0,inferredLinks:0,relations:{},fileTypes:{}},
    communities:[], gods:[], cycles:[], surprises:[], superGraphThresholdExceeded:false
  };
  function describe(id, name, graphPath, engine, headCommit, filter) {
    const builtAtCommit = engine?.builtAtCommit ?? null;
    return {
      workspaceId:id, workspaceName:name, graphPath, loaded:Boolean(engine),
      freshness:{builtAtCommit, headCommit, isStale:Boolean(builtAtCommit && headCommit && builtAtCommit !== headCommit), graphifyVersion:engine?.version ?? null, schemaVersion:engine?.schema ?? null},
      ...(engine ? engine.summary(filter) : EMPTY)
    };
  }
  async function summarize(input = {}) {
    if (input.workspaceId?.startsWith('document:')) {
      const {engine} = await engineOf(input.workspaceId);
      return describe(input.workspaceId, 'graph.json', null, engine, null, input);
    }
    const workspace = await resolve(input.workspaceId);
    try {
      const loaded = await engineFor(workspace.root);
      return describe(workspace.id, workspace.name, loaded?.file ?? null, loaded?.engine, await head(workspace.root), input);
    } catch (error) {
      return {...describe(workspace.id, workspace.name, null, null, null), error:error.message};
    }
  }
  const handle = (name, handler) => orca.panels.handle(name, async input => JSON.parse(JSON.stringify(await handler(input ?? {}) ?? null)));

  handle('workspaces.list', async () => {
    const focused = await focusedId() ?? await openedFrom(), list = await localWorkspaces();
    const rows = await Promise.all(list.map(async w => {
      let hasGraph = false;
      try { hasGraph = Boolean(await graphFile(await realpath(w.path))); } catch { /* a folder that is gone has no graph */ }
      return {id:w.id, name:title(w), path:w.path, branch:w.branch ?? null, hasGraph};
    }));
    return rows.sort((a, b) => Number(b.id === focused) - Number(a.id === focused) || Number(b.hasGraph) - Number(a.hasGraph) || a.name.localeCompare(b.name));
  });
  handle('graph.summary', summarize);
  handle('graph.reload', async input => {
    if (!input.workspaceId?.startsWith('document:')) engines.delete((await resolve(input.workspaceId)).root);
    return summarize(input);
  });
  handle('graph.macroPage', async input => (await engineOf(input.workspaceId)).engine.macroPage(input));
  handle('graph.subgraph', async input => (await engineOf(input.workspaceId)).engine.subgraph(input));
  handle('graph.nodeDetail', async input => (await engineOf(input.workspaceId)).engine.nodeDetail(input.id));
  handle('graph.search', async input => (await engineOf(input.workspaceId)).engine.search(input));
  handle('context.build', async input => {
    const {engine, name} = await engineOf(input.workspaceId);
    return engine.context(input, name);
  });

  // The custom editor hands over its document in pieces, since it may be larger than one request.
  handle('studio.document', ({id, index, total, text}) => {
    if (!/^document:[\w-]{8,64}$/.test(id) || typeof text !== 'string' || !Number.isInteger(index) || !Number.isInteger(total)) throw fail('Invalid document', 'invalid_params');
    const upload = index === 0 ? {parts:[], size:0} : documents.get(id)?.upload;
    if (!upload || upload.parts.length !== index) throw fail('document_expired', 'unavailable');
    upload.parts.push(text); upload.size += text.length;
    if (upload.size > MAX_DOCUMENT_CHARS) { documents.delete(id); throw fail('This graph is too large for the editor', 'too_large'); }
    if (index + 1 < total) { remember(documents, id, {...documents.get(id), upload}, 4); return {ready:false}; }
    let raw;
    try { raw = JSON.parse(upload.parts.join('')); } catch { throw fail('This file is not valid JSON'); }
    remember(documents, id, {engine:createEngine(raw)}, 4);
    return {ready:true};
  });

  handle('graph.sync', async ({workspaceId, mode}) => {
    const workspace = await resolve(workspaceId), full = mode === 'extract', {directory} = graphLocation(workspace.root);
    if (scans.has(workspace.root)) throw fail('A scan of this workspace is already running');
    await mkdir(directory, {recursive:true, mode:0o700});
    const started = Date.now();
    // Sync re-reads changed files only; Scan starts over. Both write outside the project.
    const scan = run('graphify', ['extract', workspace.root, '--code-only', '--out', directory, ...(full ? ['--force'] : [])], {cwd:directory, env:scanEnvironment(), timeout:SCAN_LIMIT_MS, maxBuffer:20_000_000})
      .then(({stdout}) => ({ok:true, output:stdout.slice(-2000)}), error => ({ok:false, error:error.code === 'ENOENT' ? 'The graphify command was not found. Install it, then try again.' : `graphify failed: ${String(error.stderr || error.message).trim().slice(-600)}`}))
      .finally(() => scans.delete(workspace.root));
    scans.set(workspace.root, scan);
    let timer;
    const late = new Promise(done => { timer = setTimeout(() => done({ok:false, error:'Still scanning. The map will refresh by itself when it is done.'}), SCAN_REPLY_MS); });
    const result = await Promise.race([scan, late]);
    clearTimeout(timer);
    if (!result.ok) orca.log(`scan: ${result.error}`);
    return {...result, mode:full ? 'extract' : 'update', durationMs:Date.now() - started, command:full ? 'graphify extract --force' : 'graphify extract', ...(result.ok && {summary:await summarize({workspaceId:workspace.id})})};
  });

  async function agents(workspaceId) {
    const {id} = await resolve(workspaceId), list = (await orca.host.call('agents.list', {workspaceId:id})).agents;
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
    const {terminalId} = await orca.host.call('agent.launch', {workspaceId:(await resolve(workspaceId)).id, agent, prompt:String(prompt).slice(0, 14000)});
    return {ok:true, terminalId};
  });
  handle('editor.open', async ({workspaceId, sourceFile, line}) => {
    const workspace = await resolve(workspaceId);
    let target;
    try { target = await realpath(path.resolve(workspace.root, String(sourceFile))); }
    catch { throw fail(`${sourceFile} is not in this workspace any more`); }
    if (!target.startsWith(workspace.root + path.sep)) throw fail('That file is outside the workspace');
    await orca.host.call('editor.open', {workspaceId:workspace.id, path:target});
    return {opened:true, note:`Opened ${sourceFile}${line ? ` — go to line ${line}` : ''}`};
  });

  handle('studio.openWindow', async ({workspaceId}) => {
    await openWindow((await resolve(workspaceId)).root);
    return {opened:true};
  });
  orca.commands.register('graph-studio.open-window', async () => {
    await openWindow((await resolve(null)).root);
    return 'Opened Graph Studio in a new window';
  });

  // What the open panel checks for: another focused workspace, a rebuilt graph, or an MCP request.
  handle('studio.poll', async ({workspaceId}) => {
    const focused = await focusedId();
    if (!workspaceId || workspaceId.startsWith('document:')) return {focused, modified:null, navigation:null};
    const {root} = await resolve(workspaceId), action = await latest(root);
    let navigation = null;
    if (action?.ids?.length) {
      const ids = action.ids, note = 'Shown by your agent';
      navigation = {token:action.token, payload:
        action.name === 'graphify_show_path' ? {workspaceId, lens:'dag', dagMode:'path', nodeId:ids[0], targetNodeId:ids.at(-1), note} :
        action.name === 'graphify_show_community' ? {workspaceId, lens:'dag', dagMode:'community', communityId:String(action.community), note} :
        {workspaceId, lens:'map', nodeId:ids[0], note}};
    }
    return {focused, modified:(await graphFile(root))?.modified ?? null, navigation};
  });
}
