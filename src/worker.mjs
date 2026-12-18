import {execFile} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {mkdir,open,readFile,readdir,realpath,rm,stat,writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {createSyncer} from './autosync.mjs';
import {mergeGraphs,projectNames,withBackend} from './combine.mjs';
import {createEngine} from './engine.mjs';
import {FEATURES_VERSION,createFeatures} from './features.mjs';
import {WEB_VERSION,webCalls} from './web.mjs';
import {home,MERGED_FILE,TAB_FOLDER,graphLocation,mergedView,readableGraph} from './location.mjs';
import {installApp} from './install.mjs';
import {latest} from './navigation.mjs';
import {exists,lacking,matchNames,nameCommunities,readValues,runTool,single,toolNamed,writeView} from './tools.mjs';
import {createUpdater} from './update.mjs';
import {openWindow} from './window.mjs';

const run = promisify(execFile);
const VERSION = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')).version;
const MAX_GRAPH_BYTES = 300_000_000, MAX_MERGED_BYTES = 700_000_000, LARGE_BYTES = 150_000_000, MAX_DOCUMENT_CHARS = 60_000_000;
const AGENTS = new Set(['claude','cursor','antigravity','codex']);
// Panels give up on a request at two minutes; answer before that and let the scan go on.
const SCAN_REPLY_MS = 100_000, SCAN_LIMIT_MS = 1_200_000;
// Where graphify remembers what a project is read with.
const BUILD_OPTIONS = '.graphify_build.json';
const MERGED = 'merged:', MAX_MERGED = 12, KEPT_MERGES = 5;
const BACKEND = fileURLToPath(new URL('./backend.py', import.meta.url)), FEATURES = fileURLToPath(new URL('./features.py', import.meta.url));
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
// graphify brings its own Python; the one macOS has may be too old to parse the project.
async function graphifyPython() {
  for (const folder of PATHS) {
    try {
      const found = /^#!(\/\S*python\S*)/.exec(await readFile(path.join(folder, 'graphify'), 'utf8'))?.[1];
      if (found) return found;
    } catch { /* try the next place */ }
  }
  return 'python3';
}
async function readGraphText(file) {
  const handle = await open(file, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw fail('graph.json is not a regular file');
    if (info.size > MAX_GRAPH_BYTES) throw fail('graph.json is larger than 300 MB');
    return await handle.readFile('utf8');
  } finally { await handle.close(); }
}

export default function activate(orca) {
  installApp(VERSION).catch(error => orca.log(`copying the helper scripts failed: ${error.message}`));
  const engines = new Map(), documents = new Map();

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
    if (newest.root?.startsWith(MERGED)) return newest.root;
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
  // A merged id lists its projects' folders, each looked up like any other.
  async function members(id) {
    if (!id?.startsWith(MERGED)) return [await resolve(id)];
    const wanted = id.slice(MERGED.length).split(',').map(decodeURIComponent), found = [];
    for (const w of await localWorkspaces()) {
      const root = await realpath(w.path).catch(() => null);
      if (wanted.includes(root)) found.push({id:w.id, name:title(w), root});
    }
    if (found.length !== wanted.length) throw fail('One of the merged projects is not open in Orca any more. Merge again.');
    return wanted.map(root => found.find(w => w.root === root));
  }
  const mergedId = roots => MERGED + roots.map(encodeURIComponent).join(',');
  async function merges() {
    try { return JSON.parse(await readFile(MERGED_FILE, 'utf8')).filter(Array.isArray); } catch { return []; }
  }
  function title(w) {
    const name = w.project || w.name;
    return w.branch ? `${name} (${w.branch.replace(/^refs\/heads\//, '')})` : name;
  }
  async function graphFile(root) {
    try {
      const file = await readableGraph(root), own = graphLocation(root);
      const backend = file === await realpath(own.file).catch(() => null) ? own.backend : null;
      const at = async extra => (await stat(extra).catch(() => null))?.mtimeMs ?? 0;
      return {file, backend, names:own.names, modified:Math.max((await stat(file)).mtimeMs, backend ? await at(backend) : 0, await at(own.names))};
    }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  async function readParts(found) {
    let labels = {}, backend = null, raw;
    try { labels = JSON.parse(await readFile(path.join(path.dirname(found.file), '.graphify_labels.json'), 'utf8')) ?? {}; } catch { /* names are optional */ }
    if (found.backend) try { backend = JSON.parse(await readFile(found.backend, 'utf8')); } catch { /* made by the next sync */ }
    try { raw = JSON.parse(await readGraphText(found.file)); }
    catch (error) { throw error instanceof SyntaxError ? fail('graph.json is not valid JSON. Run Scan to rebuild it.') : error; }
    try { labels = {...labels, ...matchNames(raw, JSON.parse(await readFile(found.names, 'utf8')))}; } catch { /* named only when asked to */ }
    return {raw, labels, backend};
  }
  // Which addresses the project's front-end code calls; read again only when its graph changes.
  async function callsOf(root, found, raw) {
    const {directory, web} = graphLocation(root);
    try { const saved = JSON.parse(await readFile(web, 'utf8')); if (saved.version === WEB_VERSION && saved.modified === found.modified) return saved.calls; } catch { /* not read yet */ }
    try {
      const calls = await webCalls(root, raw);
      await mkdir(directory, {recursive:true, mode:0o700});
      await writeFile(web, JSON.stringify({version:WEB_VERSION, modified:found.modified, calls}) + '\n', {mode:0o600});
      return calls;
    } catch (error) { orca.log(`address calls: ${error.message}`); return []; }
  }
  async function engineFor(root) {
    const found = await graphFile(root);
    if (!found) return null;
    const cached = engines.get(root);
    if (cached?.file === found.file && cached.modified === found.modified) return remember(engines, root, cached, 3);
    const {raw, labels, backend} = await readParts(found);
    return remember(engines, root, {...found, engine:createEngine(withBackend(raw, backend), {labels, hideTests:true})}, 3);
  }
  async function mergedEngine(id) {
    const list = [];
    for (const w of await members(id)) { const found = await graphFile(w.root); if (found) list.push({...w, found}); }
    if (!list.length) return null;
    const modified = list.map(w => `${w.root}:${w.found.modified}`).join('\n'), cached = engines.get(id);
    if (cached?.modified === modified) return remember(engines, id, cached, 3);
    let size = 0;
    for (const w of list) size += (await stat(w.found.file)).size;
    if (size > MAX_MERGED_BYTES) throw fail('합친 그래프가 너무 커서 흐름과 연결은 볼 수 없습니다. 합치기에서 프로젝트를 줄여 주세요. 기능 탭은 그대로 볼 수 있습니다.');
    // Several graphs this size at once would run the worker out of memory.
    if (size > LARGE_BYTES) engines.clear();
    const parts = [];
    for (const w of list) { const read = await readParts(w.found); parts.push({name:path.basename(w.root), root:w.root, ...read, calls:await callsOf(w.root, w.found, read.raw)}); }
    const {raw, labels, roots} = mergeGraphs(parts);
    return remember(engines, id, {file:null, modified, roots, engine:createEngine(raw, {labels, hideTests:true})}, 3);
  }
  async function engineOf(id) {
    if (id?.startsWith('document:')) {
      const document = documents.get(id);
      if (!document?.engine) throw fail('document_expired', 'unavailable');
      return {engine:document.engine, name:'graph.json'};
    }
    if (id?.startsWith(MERGED)) {
      const merged = await mergedEngine(id);
      if (!merged) throw fail('None of these projects has a graph yet. Run Scan first.');
      return {engine:merged.engine, name:(await members(id)).map(w => w.name).join(' + ')};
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
    communities:[], gods:[], cycles:[], surprises:[]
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
    const wanted = input.workspaceId ?? (await focusedId() ? undefined : await openedFrom());
    if (wanted?.startsWith(MERGED)) {
      const name = (await members(wanted)).map(w => w.name).join(' + ');
      try { return describe(wanted, name, null, (await mergedEngine(wanted))?.engine, null, input); }
      catch (error) { return {...describe(wanted, name, null, null, null), error:error.message}; }
    }
    const workspace = await resolve(wanted);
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
      // A repository's own checkout keeps .git as a folder; a linked worktree has a .git file instead.
      const isMain = w.kind !== 'worktree' || Boolean((await stat(path.join(w.path, '.git')).catch(() => null))?.isDirectory());
      return {id:w.id, name:title(w), path:w.path, branch:w.branch ?? null, hasGraph, projectId:w.projectId ?? null, project:w.project ?? null, isMain};
    }));
    const byRoot = new Map(await Promise.all(list.map(async (w, i) => [await realpath(w.path).catch(() => w.path), rows[i]])));
    for (const roots of await merges()) {
      if (roots.every(root => byRoot.has(root))) rows.push({id:mergedId(roots), name:roots.map(root => byRoot.get(root).name).join(' + '), path:mergedId(roots), branch:null, hasGraph:roots.some(root => byRoot.get(root).hasGraph)});
    }
    return rows.sort((a, b) => Number(b.id === focused) - Number(a.id === focused) || Number(b.hasGraph) - Number(a.hasGraph) || a.name.localeCompare(b.name));
  });
  handle('workspaces.merge', async ({workspaceIds}) => {
    if (!Array.isArray(workspaceIds) || workspaceIds.length < 2 || workspaceIds.length > MAX_MERGED) throw fail(`Pick 2 to ${MAX_MERGED} projects`, 'invalid_params');
    const roots = [];
    for (const id of workspaceIds) roots.push((await resolve(String(id))).root);
    const unique = [...new Set(roots)].sort(), id = mergedId(unique);
    await writeFile(MERGED_FILE, JSON.stringify([unique, ...(await merges()).filter(other => mergedId(other) !== id)].slice(0, KEPT_MERGES)) + '\n', {mode:0o600});
    return {id};
  });
  handle('graph.summary', summarize);
  handle('graph.reload', async input => {
    if (input.workspaceId?.startsWith(MERGED)) engines.delete(input.workspaceId);
    else if (!input.workspaceId?.startsWith('document:')) engines.delete((await resolve(input.workspaceId)).root);
    return summarize(input);
  });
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
    remember(documents, id, {engine:createEngine(raw, {hideTests:true})}, 4);
    return {ready:true};
  });

  // Sync re-reads changed files only; Scan starts over. Both write outside the project.
  async function scan(root, full, extra = {}) {
    const {directory, file, backend} = graphLocation(root), options = {cwd:directory, env:{...scanEnvironment(), ...extra.env}, timeout:SCAN_LIMIT_MS, maxBuffer:20_000_000};
    await mkdir(directory, {recursive:true, mode:0o700});
    if (extra.reset) await rm(path.join(path.dirname(file), BUILD_OPTIONS), {force:true});
    let output;
    try { output = (await run('graphify', ['extract', root, ...(extra.documents ? [] : ['--code-only']), '--out', directory, ...(full ? ['--force'] : []), ...(extra.args ?? [])], options)).stdout.slice(-2000); }
    catch (error) { return {ok:false, error:error.code === 'ENOENT' ? 'The graphify command was not found. Install it, then try again.' : `graphify failed: ${String(error.stderr || error.message).trim().slice(-600)}`}; }
    // The graph is usable without these links, so a failure here is only logged.
    try { output += (await run(await graphifyPython(), ['-I', BACKEND, root, file, backend], options)).stdout; }
    catch (error) { orca.log(`backend links: ${String(error.stderr || error.message).trim().slice(-600)}`); }
    try { output += await split(root); }
    catch (error) { orca.log(`features: ${String(error.stderr || error.message).trim().slice(-600)}`); }
    return {ok:true, output};
  }
  // Domains, screens and pages are kept in a small file, so several large projects can be read at once.
  async function split(root) {
    const {directory, backend, features} = graphLocation(root), found = await graphFile(root);
    if (!found) throw fail('No graph for this workspace yet. Run Scan first.');
    await mkdir(directory, {recursive:true, mode:0o700});
    return (await run(await graphifyPython(), ['-I', FEATURES, root, found.file, found.backend ?? backend, features], {cwd:directory, env:scanEnvironment(), timeout:300_000, maxBuffer:2_000_000})).stdout;
  }
  const splitting = new Map();
  async function featuresFor(root) {
    const found = await graphFile(root);
    if (!found) return null;
    const {features} = graphLocation(root), made = async () => (await stat(features).catch(() => null))?.mtimeMs ?? 0;
    const read = async () => { try { const value = JSON.parse(await readGraphText(features)); return value.version === FEATURES_VERSION ? value : null; } catch { return null; } };
    const code = Math.max((await stat(found.file)).mtimeMs, found.backend ? (await stat(found.backend).catch(() => null))?.mtimeMs ?? 0 : 0);
    const current = await made() >= code ? await read() : null;
    if (current) return current;
    if (!splitting.has(root)) splitting.set(root, split(root).finally(() => splitting.delete(root)));
    try { await splitting.get(root); }
    catch (error) { throw error.code === 'action_failed' ? error : fail(`기능을 나누지 못했습니다: ${String(error.stderr || error.message).trim().slice(-400)}`); }
    return await read() ?? (() => { throw fail('기능을 나누지 못했습니다'); })();
  }
  const featureSets = new Map();
  async function featuresOf(id) {
    if (id?.startsWith('document:')) throw fail('Open the project itself to see its features');
    const list = await members(id), names = [], projects = [], missing = [];
    for (const w of list) {
      const features = await featuresFor(w.root);
      if (features) { projects.push({features}); names.push(path.basename(w.root)); } else missing.push(w.name);
    }
    if (!projects.length) throw fail('No graph for this workspace yet. Run Scan first.');
    const merged = Boolean(id?.startsWith(MERGED)), unique = projectNames(names);
    return {missing, ...createFeatures(projects.map((p, i) => ({...p, name:unique[i]})), merged)};
  }
  async function cachedFeatures(id, fresh) {
    const key = id ?? (await resolve(id)).id;
    if (!fresh && featureSets.has(key)) return featureSets.get(key);
    return remember(featureSets, key, await featuresOf(key), 4);
  }
  handle('graph.flow', async ({workspaceId, nodeId, up}) => {
    const {engine} = await engineOf(workspaceId), flow = engine.flow({nodeId:String(nodeId), up:up === true});
    if (!flow || workspaceId?.startsWith('document:')) return flow;
    // Naming the domain of each step helps, but the flow is worth showing without it.
    const features = await cachedFeatures(workspaceId).catch(() => null);
    const place = item => { item.place = item.file ? features?.placeOf(item.file) ?? null : null; item.children.forEach(place); item.helpers.forEach(place); };
    if (features) place(flow.root);
    return flow;
  });
  handle('graph.cards', async ({workspaceId, unitIds, nodeIds, ...request}) => {
    const {engine} = await engineOf(workspaceId);
    const ids = Array.isArray(unitIds) && request.mode === 'community' ? unitIds.map(String) : [];
    const features = ids.length ? await cachedFeatures(workspaceId) : null, groups = ids.map(id => features.groupOf(id)).filter(Boolean);
    return engine.cards({...request, expanded:Array.isArray(request.expanded) ? request.expanded.map(String) : [], nodeIds:Array.isArray(nodeIds) ? nodeIds.map(String) : undefined, groups:groups.length ? groups : undefined});
  });
  handle('features.list', async ({workspaceId}) => { const set = await cachedFeatures(workspaceId, true); return {...set.list(), missing:set.missing}; });
  handle('features.unit', async ({workspaceId, id}) => (await cachedFeatures(workspaceId)).unit(String(id)));
  handle('features.calls', async ({workspaceId, id}) => {
    const [{engine}, features] = await Promise.all([engineOf(workspaceId), cachedFeatures(workspaceId)]);
    return features.calls(String(id), engine.callsOf);
  });
  handle('features.linked', async ({workspaceId, ids}) => {
    if (!workspaceId?.startsWith(MERGED) || !Array.isArray(ids)) return [];
    const [{engine}, features] = await Promise.all([engineOf(workspaceId), cachedFeatures(workspaceId)]);
    return features.linked(ids.map(String), engine.linkedTo);
  });
  const syncer = createSyncer({scan, log:line => orca.log(line)});
  handle('graph.sync', async ({workspaceId, mode}) => {
    const full = mode === 'extract', started = Date.now(), list = await members(workspaceId);
    const all = Promise.all(list.map(w => syncer.sync(w.root, full))).then(results => results.find(r => !r.ok) ?? results[0]);
    let timer;
    const late = new Promise(done => { timer = setTimeout(() => done({ok:false, error:'Still scanning. The map will refresh by itself when it is done.'}), SCAN_REPLY_MS); });
    const result = await Promise.race([all, late]);
    clearTimeout(timer);
    if (!result.ok) orca.log(`scan: ${result.error}`);
    const shown = workspaceId?.startsWith(MERGED) ? workspaceId : list[0].id;
    return {...result, mode:full ? 'extract' : 'update', durationMs:Date.now() - started, command:full ? 'graphify extract --force' : 'graphify extract', ...(result.ok && {summary:await summarize({workspaceId:shown})})};
  });

  // The other graphify commands. Each runs on a copy of the graph that has our backend links in it.
  const execute = (command, args, options) => new Promise((done, failed) => execFile(command, args, options, (error, stdout, stderr) => {
    if (error?.code === 'ENOENT') failed(fail('The graphify command was not found. Install it, then try again.'));
    else if (error?.killed) failed(fail('graphify took too long and was stopped'));
    else done({code:error ? error.code : 0, stdout, stderr});
  }));
  async function viewOf(id) {
    const list = await members(id), name = list.map(w => w.name).join(' + '), roots = list.map(w => w.root), parts = [];
    for (const w of list) { const found = await graphFile(w.root); if (found) parts.push({name:path.basename(w.root), root:w.root, found}); }
    if (!parts.length) throw fail('No graph for this workspace yet. Run Scan first.');
    const merged = id?.startsWith(MERGED), view = merged ? mergedView(id) : graphLocation(roots[0]).view;
    return {view, name, roots, own:graphLocation(roots[0]).directory, async write() {
      const stamp = parts.map(p => `${p.root}:${p.found.modified}`).join('\n'), read = [];
      for (const p of parts) { const own = await readParts(p.found); read.push({...p, ...own, ...(merged && {calls:await callsOf(p.root, p.found, own.raw)})}); }
      const {raw, labels} = merged ? mergeGraphs(read) : {raw:withBackend(read[0].raw, read[0].backend), labels:read[0].labels};
      await writeView(view, {raw, labels, root:merged ? null : roots[0], stamp});
    }};
  }
  async function claudeFolders() {
    const names = (await readdir(homedir(), {withFileTypes:true})).filter(e => e.isDirectory() && /^\.claude(-[\w.-]+)?$/.test(e.name)).map(e => e.name).sort(), found = [];
    for (const name of names) if (await exists(path.join(homedir(), name, '.claude.json')) || name === '.claude') found.push(name);
    return found;
  }
  const jobs = new Map();
  let working = 0;
  // An update stops this worker, so it waits for scans and tools to finish.
  const updater = createUpdater({folder:home, version:VERSION, busy:() => working > 0 || syncer.busy()});
  handle('studio.update', async ({check, auto}) => {
    if (typeof auto === 'boolean') await updater.setAuto(auto);
    if (check === true) await updater.check(true);
    return updater.state();
  });
  handle('tools.options', async () => ({accounts:await claudeFolders()}));
  handle('tools.run', async ({workspaceId, tool, values, account, confirmed}) => {
    if (workspaceId?.startsWith('document:')) throw fail('Open the project itself to use these tools');
    const key = JSON.stringify([workspaceId, tool, values, account]);
    if (!jobs.has(key)) {
      let start;
      if (tool === 'label') {
        if (confirmed !== true) throw fail('Confirm first that names may be sent', 'invalid_params');
        if (!(await claudeFolders()).includes(account)) throw fail('Unknown Claude account', 'invalid_params');
        if (workspaceId?.startsWith(MERGED)) throw fail('Name the communities of each project on its own');
        start = async () => {
          const {root} = await resolve(workspaceId), {directory, names} = graphLocation(root), found = await graphFile(root);
          if (!found) throw fail('No graph for this workspace yet. Run Scan first.');
          await mkdir(directory, {recursive:true, mode:0o700});
          const saved = await nameCommunities({file:found.file, directory, config:path.join(homedir(), account), run:execute, env:scanEnvironment(), known:values?.missing?.text === '1' ? (await readParts(found)).labels : null});
          await writeFile(names, JSON.stringify(saved) + '\n', {mode:0o600});
          return {ok:true, output:saved.map(s => `${s.name} (${s.members.length})`).join('\n')};
        };
      } else {
        const wanted = toolNamed(tool);
        if (!wanted) throw fail('Unknown tool', 'invalid_params');
        if (wanted.asks && confirmed !== true) throw fail('Confirm first what this changes', 'invalid_params');
        if (single(wanted) && workspaceId?.startsWith(MERGED)) throw fail('프로젝트 하나만 연 상태에서 쓸 수 있습니다. 왼쪽 위에서 프로젝트를 하나 고르세요.');
        const hasSymbols = [...Object.values(wanted.needs ?? {}), ...Object.values(wanted.options ?? {}).map(o => o.kind)].some(kind => ['id', 'name', 'label', 'file'].includes(kind));
        const engine = hasSymbols || !single(wanted) ? (await engineOf(workspaceId)).engine : null, checked = readValues(wanted, values, id => engine.nodeDetail(id));
        if (wanted.scan) {
          const {root} = await resolve(workspaceId), claude = tool === 'documents' && (checked.backend ?? 'claude-cli') === 'claude-cli';
          if (claude && !(await claudeFolders()).includes(account)) throw fail('Unknown Claude account', 'invalid_params');
          const providers = await readFile(path.join(homedir(), '.graphify', 'providers.json'), 'utf8').then(JSON.parse, () => ({}));
          const extra = wanted.scan(checked, {config:claude ? path.join(homedir(), account) : null, keyOf:name => Object.hasOwn(providers, name) ? providers[name].env_key : null});
          start = async () => { const done = await syncer.sync(root, checked.force === true, extra); return {ok:done.ok, output:done.output?.trim() || lacking(done.error ?? '') || done.error, truncated:false}; };
        } else start = async () => {
          const view = await viewOf(workspaceId);
          // What works on the project's own folder has no use for a copy of the graph.
          if (!single(wanted) || wanted.at === 'view' || tool === 'reflect') await view.write();
          else await mkdir(view.own, {recursive:true, mode:0o700});
          return runTool(wanted, {...view, values:checked, run:execute, env:scanEnvironment()});
        };
      }
      working += 1;
      jobs.set(key, start().catch(error => ({ok:false, output:error.message})).finally(() => { working -= 1; }));
    }
    // A long one is asked for again until it is done.
    let timer;
    const result = await Promise.race([jobs.get(key), new Promise(done => { timer = setTimeout(() => done({pending:true}), SCAN_REPLY_MS); })]);
    clearTimeout(timer);
    if (!result.pending) jobs.delete(key);
    return result;
  });
  // The panel names a tool, not a path: only what that tool exported can be opened.
  handle('tools.open', async ({workspaceId, tool, reveal}) => {
    const {file} = toolNamed(tool) ?? {};
    if (!file) throw fail('Nothing to open', 'invalid_params');
    const target = path.join((await viewOf(workspaceId)).view, file);
    if (!await exists(target)) throw fail('That file is gone. Export it again.');
    await run('/usr/bin/open', reveal ? ['-R', target] : [target]);
    return {opened:true};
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
    let workspace, file = String(sourceFile);
    if (workspaceId?.startsWith(MERGED)) {
      // Merged files are named `<project>/<path>`.
      const list = [], project = file.slice(0, file.indexOf('/'));
      for (const w of await members(workspaceId)) if (await graphFile(w.root)) list.push(w);
      workspace = list[projectNames(list.map(w => path.basename(w.root))).indexOf(project)];
      if (!workspace) throw fail(`${sourceFile} is not in these projects any more`);
      file = file.slice(project.length + 1);
    } else workspace = await resolve(workspaceId);
    let target;
    try { target = await realpath(path.resolve(workspace.root, file)); }
    catch { throw fail(`${sourceFile} is not in this workspace any more`); }
    if (!target.startsWith(workspace.root + path.sep)) throw fail('That file is outside the workspace');
    await orca.host.call('editor.open', {workspaceId:workspace.id, path:target});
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
