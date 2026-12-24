// The studio's features, shared by the Orca worker and the MCP server. Nothing here needs Orca's panel API.
import {execFile,spawn} from 'node:child_process';
import {mkdir,open,readFile,readdir,realpath,rename,rm,rmdir,stat,writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {createSyncer} from './autosync.mjs';
import {withLock} from './lock.mjs';
import {listSaved,newSavedId,readSaved,removeSaved,writeSaved} from './saved.mjs';
import {readNotes,removeNote,writeNote} from './notes.mjs';
import {commentAt} from './comments.mjs';
import {codeAt} from './code.mjs';
import {compareWithMain,nodeChange,removedFrom} from './changes.mjs';
import {MAX_CARDS} from './cards.mjs';
import {mergedTableOf,mergeGraphs,projectNames,withBackend} from './combine.mjs';
import {createEngine} from './engine.mjs';
import {FEATURES_VERSION,createFeatures} from './features.mjs';
import {WEB_VERSION,webCalls} from './web.mjs';
import {MERGED_FILE,NOTES_FOLDER,SAVED_FOLDER,SCHEMA_FILE,TAB_FOLDER,graphLocation,home as DATA_HOME,mergedView,readableGraph} from './location.mjs';
import {MAX_CARD_COLUMNS,joinSchema,readMysql,schemaSummary,tableColumns,tableComment,withSchema} from './database.mjs';
import {exists,lacking,matchNames,nameCommunities,readValues,runTool,single,toolNamed,writeView} from './tools.mjs';


const run = promisify(execFile);
const MAX_GRAPH_BYTES = 300_000_000, MAX_MERGED_BYTES = 700_000_000, LARGE_BYTES = 150_000_000, MAX_DOCUMENT_CHARS = 60_000_000;
// Panels give up on a request at two minutes; answer before that and let the scan go on.
const SCAN_REPLY_MS = 100_000, SCAN_LIMIT_MS = 1_200_000;
// Where graphify remembers what a project is read with.
const BUILD_OPTIONS = '.graphify_build.json';
export const MERGED = 'merged:';
const MAX_MERGED = 12, KEPT_MERGES = 5, MAX_SAVED_STARTS = 8, MAX_SAVED_PINS = 30;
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
// Homebrew keeps mysql-client out of the PATH.
const MYSQL_PATHS = ['/opt/homebrew/opt/mysql-client/bin', '/usr/local/opt/mysql-client/bin', '/usr/local/mysql/bin'];
/** Runs a database client and gives its output; what it printed on failure becomes the error, without its warnings. */
function runClient(command, args, {env = {}, input = ''} = {}) {
  const base = scanEnvironment();
  return new Promise((done, failed) => {
    const child = spawn(command, args, {env:{...base, PATH:[base.PATH, ...MYSQL_PATHS].join(path.delimiter), ...env}, stdio:['pipe', 'pipe', 'pipe'], timeout:60_000});
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { if (stdout.length < 50_000_000) stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', error => failed(error.code === 'ENOENT'
      ? fail(command === 'docker' ? 'docker 명령을 찾지 못했습니다.' : 'mysql 명령을 찾지 못했습니다. brew install mysql-client로 설치하거나, MySQL이 Docker에서 돈다면 컨테이너 이름을 넣으세요.')
      : error));
    child.on('close', code => {
      if (code === 0) return done(stdout);
      const said = stderr.split('\n').map(line => line.trim()).filter(line => line && !/\[Warning\]/.test(line));
      failed(fail(`MySQL: ${said.at(-1) ?? `exited with ${code}`}`));
    });
    child.stdin.end(input);
  });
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

/**
 * `host.listWorkspaces()` gives Orca's workspace rows as they are; `host.focusedId()` the focused one's id, or null.
 * Returns the panel's handlers by name, and what the worker's own handlers need.
 */
export function createStudio({host, log = () => {}}) {
  const engines = new Map(), documents = new Map();

  const isTabFolder = w => path.resolve(w.path) === TAB_FOLDER;
  async function listed() {
    return (await host.listWorkspaces()).filter(w => !w.hostId || w.hostId === 'local');
  }
  async function localWorkspaces() { return (await listed()).filter(w => !isTabFolder(w)); }
  // The tab's own folder has no code, so focusing it means no project is focused.
  async function focusedId() {
    const id = await host.focusedId();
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
    return {id:workspace.id, name:title(workspace), repo:workspace.project || workspace.name, root:await realpath(workspace.path), path:workspace.path};
  }
  // A merged id lists its projects' folders, each looked up like any other.
  async function members(id) {
    if (!id?.startsWith(MERGED)) return [await resolve(id)];
    const wanted = id.slice(MERGED.length).split(',').map(decodeURIComponent), found = [];
    for (const w of await localWorkspaces()) {
      const root = await realpath(w.path).catch(() => null);
      if (wanted.includes(root)) found.push({id:w.id, name:title(w), repo:w.project || w.name, root, path:w.path});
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
      return {file, backend, names:own.names, modified:Math.max((await stat(file)).mtimeMs, backend ? await at(backend) : 0, await at(own.names), await at(SCHEMA_FILE))};
    }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  async function readSchemaFile() {
    try { return JSON.parse(await readFile(SCHEMA_FILE, 'utf8')); } catch { return null; }
  }
  async function readParts(found) {
    let labels = {}, backend = null, raw;
    try { labels = JSON.parse(await readFile(path.join(path.dirname(found.file), '.graphify_labels.json'), 'utf8')) ?? {}; } catch { /* names are optional */ }
    if (found.backend) try { backend = withSchema(JSON.parse(await readFile(found.backend, 'utf8')), await readSchemaFile()); } catch { /* made by the next sync */ }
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
    } catch (error) { log(`address calls: ${error.message}`); return []; }
  }
  // A backend file written by an older backend.py lacks what drawings now show: it is written again once.
  const BACKEND_OUTPUT = 3, refreshed = new Set();
  async function freshBackend(root, found) {
    if (!found?.backend || refreshed.has(root)) return found;
    refreshed.add(root);
    let version = 0;
    try { version = Number(/^\{"version":\s*(\d+)/.exec(await readFile(found.backend, {encoding:'utf8', flag:'r'}).then(text => text.slice(0, 40)))?.[1] ?? 0); } catch { return found; }
    if (version >= BACKEND_OUTPUT) return found;
    const {directory, file, backend, tables} = graphLocation(root);
    try { await run(await graphifyPython(), ['-I', BACKEND, root, file, backend, `--tables=${tables}`], {cwd:directory, env:scanEnvironment(), timeout:SCAN_LIMIT_MS, maxBuffer:20_000_000}); }
    catch (error) { log(`backend links: ${String(error.stderr || error.message).trim().slice(-600)}`); return found; }
    return (await graphFile(root)) ?? found;
  }
  async function engineFor(root) {
    const found = await freshBackend(root, await graphFile(root));
    if (!found) return null;
    const cached = engines.get(root);
    if (cached?.file === found.file && cached.modified === found.modified) return remember(engines, root, cached, 3);
    const {raw, labels, backend} = await readParts(found);
    return remember(engines, root, {...found, engine:createEngine(withBackend(raw, backend), {labels, hideTests:true})}, 3);
  }
  async function mergedEngine(id) {
    const list = [];
    for (const w of await members(id)) { const found = await freshBackend(w.root, await graphFile(w.root)); if (found) list.push({...w, found}); }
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
  const handlers = {}, handle = (name, handler) => { handlers[name] = handler; };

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
    return {id:await keepMerge(roots)};
  });
  // The newest merge goes first; only the last few are kept in the list.
  async function keepMerge(roots) {
    const unique = [...new Set(roots)].sort(), id = mergedId(unique);
    await writeFile(MERGED_FILE, JSON.stringify([unique, ...(await merges()).filter(other => mergedId(other) !== id)].slice(0, KEPT_MERGES)) + '\n', {mode:0o600});
    return id;
  }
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
    const {directory} = graphLocation(root);
    await mkdir(directory, {recursive:true, mode:0o700});
    // The panel's worker and an agent's MCP server must not run graphify on one project at once.
    return withLock(path.join(directory, 'scan.lock'), () => scanNow(root, full, extra), {staleMs:SCAN_LIMIT_MS + 60_000});
  }
  async function scanNow(root, full, extra) {
    const {directory, file, backend, tables} = graphLocation(root), options = {cwd:directory, env:{...scanEnvironment(), ...extra.env}, timeout:SCAN_LIMIT_MS, maxBuffer:20_000_000};
    if (extra.reset) await rm(path.join(path.dirname(file), BUILD_OPTIONS), {force:true});
    let output = '';
    const extract = async force => (await run('graphify', ['extract', root, ...(extra.documents ? [] : ['--code-only']), '--out', directory, ...(force ? ['--force'] : []), ...(extra.args ?? [])], options)).stdout.slice(-2000);
    // After reading only what changed, the backend step also checks the graph still matches the code;
    // after reading everything, it notes what still looks off, which is how graphify names it.
    const links = async check => {
      try { return (await run(await graphifyPython(), ['-I', BACKEND, root, file, backend, check ? '--check' : '--settle', `--tables=${tables}`], options)).stdout; }
      // The graph is usable without these links, so a failure here is only logged.
      catch (error) { log(`backend links: ${String(error.stderr || error.message).trim().slice(-600)}`); return ''; }
    };
    try {
      output = await extract(full);
      let linked = await links(!full);
      const stale = /^stale: (\d+) files: (.*)$/m.exec(linked);
      if (stale) {
        // An update that stopped halfway leaves old code under a current commit; reading what changed never mends it.
        log(`stale graph for ${path.basename(root)}: ${stale[2]}`);
        output = `${await extract(true)}\n그래프가 코드와 달라(파일 ${stale[1]}개, 예: ${stale[2]}) 처음부터 다시 읽었습니다.\n`;
        linked = await links(false);
      }
      output += linked;
    }
    catch (error) { return {ok:false, error:error.code === 'ENOENT' ? 'The graphify command was not found. Install it, then try again.' : `graphify failed: ${String(error.stderr || error.message).trim().slice(-600)}`}; }
    try { output += await split(root); }
    catch (error) { log(`features: ${String(error.stderr || error.message).trim().slice(-600)}`); }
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
    const list = await members(id), names = [], projects = [], missing = [], folders = [], repos = [];
    for (const w of list) {
      const features = await featuresFor(w.root);
      if (features) { projects.push({features}); names.push(path.basename(w.root)); folders.push(w.root); repos.push(w.repo || path.basename(w.root)); } else missing.push(w.name);
    }
    if (!projects.length) throw fail('No graph for this workspace yet. Run Scan first.');
    const merged = Boolean(id?.startsWith(MERGED)), unique = projectNames(names);
    // A worktree's folder is named for its branch: shown, a project goes by its repository's name, unless two share it.
    const shown = unique.map((name, i) => repos.filter(r => r === repos[i]).length > 1 ? name : repos[i]);
    return {missing, roots:new Map(unique.map((name, i) => [name, folders[i]])), repos:Object.fromEntries(unique.map((name, i) => [name, shown[i]])), ...createFeatures(projects.map((p, i) => ({...p, name:unique[i]})), merged)};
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
    const drawn = engine.cards({...request, expanded:Array.isArray(request.expanded) ? request.expanded.map(String) : [], nodeIds:Array.isArray(nodeIds) ? nodeIds.map(String) : undefined, groups:groups.length ? groups : undefined});
    // A table's card lists its columns: as the database has them when it was read (db_schema), or else as its model declares them.
    const tables = drawn?.cards.filter(card => card.tables) ?? [];
    const schema = tables.length ? await readSchemaFile() : null;
    for (const card of tables) {
      const table = engine.node(card.rows[0]?.id ?? card.id), read = table && schema && tableColumns(table.label, table.database, schema);
      if (read) Object.assign(card, {columns:read.list, columnCount:read.count, database:read.database, columnsFrom:'db'});
      else if (table?.columns?.length) Object.assign(card, {columns:table.columns.slice(0, MAX_CARD_COLUMNS), columnCount:table.columns.length, columnsFrom:'code'});
    }
    return drawn;
  });
  handle('features.list', async ({workspaceId}) => { const set = await cachedFeatures(workspaceId, true); return {...set.list(), missing:set.missing, repos:set.repos ?? {}}; });
  // In a merged view a unit also uses what it reaches in the other projects through an address; without the merged graph (too big), only its own project's.
  handle('features.unit', async ({workspaceId, id}) => {
    const features = await cachedFeatures(workspaceId);
    const engine = workspaceId?.startsWith(MERGED) ? (await engineOf(workspaceId).catch(() => null))?.engine : null;
    return features.unit(String(id), engine?.linkedTo ?? null);
  });
  handle('features.calls', async ({workspaceId, id}) => {
    const [{engine}, features] = await Promise.all([engineOf(workspaceId), cachedFeatures(workspaceId)]);
    return features.calls(String(id), engine.callsOf);
  });
  handle('features.linked', async ({workspaceId, ids}) => {
    if (!workspaceId?.startsWith(MERGED) || !Array.isArray(ids)) return [];
    const [{engine}, features] = await Promise.all([engineOf(workspaceId), cachedFeatures(workspaceId)]);
    return features.linked(ids.map(String), engine.linkedTo);
  });
  const syncer = createSyncer({scan, log});
  handle('graph.sync', async ({workspaceId, mode}) => {
    const full = mode === 'extract', started = Date.now(), list = await members(workspaceId);
    const all = Promise.all(list.map(w => syncer.sync(w.root, full))).then(results => results.find(r => !r.ok) ?? results[0]);
    let timer;
    const late = new Promise(done => { timer = setTimeout(() => done({ok:false, error:'Still scanning. The map will refresh by itself when it is done.'}), SCAN_REPLY_MS); });
    const result = await Promise.race([all, late]);
    clearTimeout(timer);
    if (!result.ok) log(`scan: ${result.error}`);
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
      } else if (tool === 'mysql') {
        if (confirmed !== true) throw fail('Confirm first what this changes', 'invalid_params');
        const checked = readValues(toolNamed('mysql'), values, () => null);
        start = async () => {
          const read = await readMysql(checked, runClient);
          if (!Object.keys(read.databases).length) return {ok:false, output:'읽을 데이터베이스가 없습니다. 사용자에게 information_schema를 볼 권한이 있는지, 데이터베이스 이름이 맞는지 확인하세요.'};
          const saved = joinSchema(await readSchemaFile(), read);
          await mkdir(DATA_HOME, {recursive:true, mode:0o700});
          await writeFile(SCHEMA_FILE, JSON.stringify(saved) + '\n', {mode:0o600});
          return {ok:true, output:schemaSummary(read, saved)};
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
  // A view's graph, and for a merged view the folder of each project name its ids start with.
  async function placesOf(id) {
    if (id?.startsWith(MERGED)) { const merged = await mergedEngine(id); return merged && {engine:merged.engine, roots:merged.roots}; }
    const {root} = await resolve(id), loaded = await engineFor(root);
    return loaded && {engine:loaded.engine, roots:null, root};
  }
  // What was picked in one view, named as another view names it: `X` in a project is `<name>::X` in a
  // merged view, a folder `src` is `<name>/src`. What the other view does not have is left out.
  handle('workspaces.carry', async ({from, to, nodeIds, unitIds, folder}) => {
    const none = {nodes:{}, units:{}, folder:null};
    if (!from || !to || from.startsWith('document:') || to.startsWith('document:')) return none;
    const [a, b] = await Promise.all([placesOf(from), placesOf(to)]);
    if (!a || !b) return none;
    const nameIn = (roots, root) => [...roots].find(([, r]) => r === root)?.[0] ?? null;
    const move = (value, sep) => {
      let root = a.root, local = String(value);
      if (a.roots) { const i = local.indexOf(sep); if (i < 0) return null; root = a.roots.get(local.slice(0, i)); local = local.slice(i + sep.length); }
      if (!b.roots) return root === b.root ? local : null;
      const name = nameIn(b.roots, root);
      return name ? `${name}${sep}${local}` : null;
    };
    const nodes = {}, units = {};
    for (const id of Array.isArray(nodeIds) ? nodeIds.map(String) : []) {
      const moved = move(id, '::');
      if (moved && b.engine.nodeDetail(moved)) nodes[id] = moved;
    }
    if (Array.isArray(unitIds) && unitIds.length) {
      const [fa, fb] = await Promise.all([cachedFeatures(from).catch(() => null), cachedFeatures(to).catch(() => null)]);
      for (const key of fa && fb ? unitIds.map(String) : []) {
        if (key === '*') { units[key] = key; continue; } // every domain, in any project
        const unit = fa.local(key), name = unit && nameIn(fb.roots, fa.roots.get(unit.projectName)), moved = name && fb.keyOf(name, unit.id);
        if (moved) units[key] = moved;
      }
    }
    return {nodes, units, folder:folder ? move(folder, '/') : null};
  });

  // Saved views are kept together; each names the project, or the merged projects, it shows.
  const rootsOf = project => project?.startsWith(MERGED) ? project.slice(MERGED.length).split(',').map(decodeURIComponent) : [project];
  async function savedOf(id) {
    if (id?.startsWith('document:')) throw fail('Open the project itself to save what you see');
    const list = await members(id);
    return {project:id?.startsWith(MERGED) ? id : list[0].root, name:list.map(w => w.name).join(' + '), roots:list.map(w => w.root), root:list.length === 1 ? list[0].root : null};
  }
  // Version 0.23.0 kept them beside each project's graph: move those once.
  let moved = null;
  const settled = () => moved ??= (async () => {
    for (const parent of [path.join(DATA_HOME, 'projects'), path.join(DATA_HOME, 'merged')]) {
      for (const name of await readdir(parent).catch(() => [])) {
        const folder = path.join(parent, name, 'saved');
        for (const file of await readdir(folder).catch(() => [])) {
          if (!file.endsWith('.json')) continue;
          const found = await readSaved(folder, file.slice(0, -5));
          if (!found) continue;
          const roots = found.entry.roots ?? rootsOf(found.entry.project), {v, ...rest} = found.entry;
          const entry = {...rest, roots, projectName:rest.projectName ?? roots.map(root => path.basename(root)).join(' + ')};
          // Another process may have moved it already, and changed it since.
          if (!await readSaved(SAVED_FOLDER, entry.id)) await writeSaved(SAVED_FOLDER, entry, savedHead(entry) + oldBody(found.markdown, rest));
          await removeSaved(folder, entry.id);
        }
        await rmdir(folder).catch(() => {});
      }
    }
  })().catch(error => { moved = null; log(`moving saved views: ${error.message}`); });
  // 0.23.0 wrote the head without a mark: the name, the - lines, then the memo, then what the view shows.
  function oldBody(markdown, entry) {
    let at = markdown.indexOf('\n') + 1;
    for (const line of markdown.slice(at).split('\n')) { if (line === '' || line.startsWith('- ')) at += line.length + 1; else break; }
    if (entry.memo && markdown.startsWith(entry.memo, at)) at += entry.memo.length;
    return markdown.slice(at).replace(/^\n+/, '');
  }
  const savedEntry = async id => {
    await settled();
    const found = await readSaved(SAVED_FOLDER, String(id));
    if (!found) throw fail('That saved view is gone');
    return found;
  };
  // The text: a head with the name and memo, then what the view shows, kept apart so the head can be rewritten.
  const TEXT_MARK = '<!-- graph-studio:view -->';
  const savedHead = entry => [`# ${entry.name}`, '', `- 프로젝트: ${entry.projectName}`, `- 화면: ${LENS_NAMES[entry.lens] ?? entry.lens ?? ''}`, `- 저장: ${new Date(entry.updatedAt).toISOString()}`,
    ...(entry.commit ? [`- 커밋: ${entry.commit}`] : []), ...(entry.memo ? ['', entry.memo] : []), '', TEXT_MARK, ''].join('\n');
  const LENS_NAMES = {features:'기능', flow:'흐름', dag:'Call Flow & Blast', radar:'Risk Radar'};
  const MAX_FLOW_LINES = 400;
  // The same view as text, for reading outside the studio or handing to an agent.
  async function viewText(id, place, entry) {
    const v = entry.view ?? {}, lines = [], shown = new Set([v.noted, v.cards?.noted].flatMap(list => Array.isArray(list) ? list.map(String) : []));
    const {engine} = await engineOf(id).catch(() => ({engine:null}));
    if (!engine) return '';
    const where = step => step.file ? ` — \`${step.file}${step.line ? `:${step.line}` : ''}\`` : '';
    // Past what the text spells out, each by name and place, so nothing saved goes unsaid.
    const named = id => { const at = engine.node(id); return at ? `- ${at.label}${where(at)}` : `- ${id} (그래프에 없음)`; };
    if (v.lens === 'flow' && v.dagFocusNodeId) {
      const flow = engine.flow({nodeId:String(v.dagFocusNodeId), up:v.flow?.up === true});
      if (flow) {
        lines.push(`## ${v.flow?.up ? '여기로 오는 흐름' : '여기서 시작하는 흐름'}`, '');
        const walk = (step, depth) => {
          if (lines.length > MAX_FLOW_LINES) return;
          shown.add(step.id);
          lines.push(`${'  '.repeat(depth)}- ${step.owner && !step.label.includes('.') ? `${step.owner}.` : ''}${step.label}${where(step)}${step.relation && depth ? ` (${step.relation})` : ''}${step.again ? ' ↺' : ''}`);
          for (const child of step.again ? [] : step.children) walk(child, depth + 1);
        };
        walk(flow.root, 0);
        if (lines.length > MAX_FLOW_LINES) lines.push('- …');
      }
    } else if ((v.lens === 'dag' && (v.dagMode ?? 'community') === 'community') || v.lens === 'features') {
      const ids = v.lens === 'features' ? [v.featureId].filter(Boolean) : (v.drawnUnitIds ?? []);
      const features = ids.length ? await cachedFeatures(id).catch(() => null) : null;
      for (const unitId of ids) {
        const unit = features?.unit(String(unitId));
        if (!unit) continue;
        lines.push('', `## ${unit.name}`, '');
        for (const e of unit.entries.slice(0, 60)) shown.add(e.id);
        for (const e of unit.entries.slice(0, 60)) lines.push(`- ${e.label}${e.file ? ` — \`${e.file}${e.line ? `:${e.line}` : ''}\`` : ''}`);
        // No entry points, as in a shared folder: its own files say what it is.
        if (!unit.entries.length) for (const f of (unit.own ?? []).slice(0, 60)) lines.push(`- \`${f.path}\`${f.symbols ? ` (${f.symbols})` : ''}`);
      }
    } else if (v.lens === 'dag' && v.dagFocusNodeId) {
      // Several starts drawn together, as the front end and back end of one ticket: what is around each.
      const together = ['ego', 'blast'].includes(v.dagMode) && Array.isArray(v.dagStartIds) && v.dagStartIds.length > 1 ? v.dagStartIds.slice(0, MAX_SAVED_STARTS).map(String) : null;
      if (together) lines.push('', `시작점 ${v.dagStartIds.length}개를 함께 그립니다.`);
      for (const start of together ?? [String(v.dagFocusNodeId)]) try {
        lines.push('', engine.context({kind:'subgraph', nodeId:start, targetNodeId:v.dagTargetNodeId ?? undefined, subgraphMode:v.dagMode}, place.name).markdown);
        for (const n of engine.subgraph({mode:v.dagMode ?? 'ego', nodeId:start, targetNodeId:v.dagTargetNodeId ?? undefined}).nodes) shown.add(n.id);
      }
      catch { /* the code is gone from the graph */ }
      const rest = together ? v.dagStartIds.slice(MAX_SAVED_STARTS).map(String) : [];
      if (rest.length) lines.push('', `### 나머지 시작점 ${rest.length}개`, '', ...rest.map(named));
    }
    const pinned = (v.pinned ?? []).map(p => String(p.id));
    if (pinned.length) try { lines.push('', '## 핀으로 모은 코드', '', engine.context({kind:'pinned', nodeIds:pinned.slice(0, MAX_SAVED_PINS)}, place.name).markdown); } catch { /* gone */ }
    if (pinned.length > MAX_SAVED_PINS) lines.push('', `### 나머지 핀 ${pinned.length - MAX_SAVED_PINS}개`, '', ...pinned.slice(MAX_SAVED_PINS).map(named));
    for (const p of pinned) shown.add(p);
    const {notes} = shown.size ? await notesOf(id).catch(() => ({notes:{}})) : {notes:{}}, noted = [...shown].filter(n => Object.hasOwn(notes, n));
    if (noted.length) lines.push('', '## 메모', '', ...noted.map(n => {
      const at = engine.node(n);
      return `- \`${at?.label ?? n}\`${at?.file ? ` (\`${at.file}${at.line ? `:${at.line}` : ''}\`)` : ''}: ${notes[n].text.replace(/\s*\n\s*/g, ' / ')}`;
    }));
    return lines.join('\n').replace(/^\n+/, '') + '\n';
  }
  handle('views.list', async ({project} = {}) => {
    await settled();
    const all = await listSaved(SAVED_FOLDER);
    if (!project) return all;
    return all.filter(e => String(project).startsWith(MERGED) ? e.project === project : (e.roots ?? rootsOf(e.project)).includes(project));
  });
  handle('views.get', async ({id}) => savedEntry(id));
  handle('views.save', async ({workspaceId, id, name, memo, view}) => {
    const place = await savedOf(workspaceId), now = Date.now(), title = String(name ?? '').trim().slice(0, 200);
    if (!title) throw fail('Give it a name', 'invalid_params');
    if (!view || typeof view !== 'object') throw fail('Nothing to save', 'invalid_params');
    await settled();
    const before = id ? await readSaved(SAVED_FOLDER, String(id)) : null;
    if (id && !before) throw fail('That saved view is gone', 'invalid_params');
    if (before && before.entry.project !== place.project) throw fail('다른 프로젝트에서 저장한 화면이라 덮어쓸 수 없습니다. 새로 저장해 주세요.', 'invalid_params');
    const {textEdited, ...earlier} = before?.entry ?? {};
    const entry = {id:before ? earlier.id : newSavedId(), name:title, memo:String(memo ?? '').slice(0, 20_000), createdAt:before?.entry.createdAt ?? now, updatedAt:now,
      project:place.project, projectName:place.name, roots:place.roots, lens:view.lens ?? null, view, commit:place.root ? await head(place.root) : null};
    await writeSaved(SAVED_FOLDER, entry, savedHead(entry) + await viewText(workspaceId, place, entry));
    const limits = await savedLimits(workspaceId, view);
    // The text follows the drawing: one written by hand gives way to the new drawing's.
    if (textEdited) limits.warnings = [...(limits.warnings ?? []), '손으로 고친 글은 바뀐 그림에 맞춰 새로 적었습니다.'];
    return {id:entry.id, ...limits};
  });
  // Everything picked is saved; what the drawing or the text leaves out, or what the graph does not have, is said.
  async function savedLimits(workspaceId, view) {
    const warnings = [], starts = Array.isArray(view.dagStartIds) ? view.dagStartIds.map(String) : [], pins = Array.isArray(view.pinned) ? view.pinned.map(p => String(p?.id)) : [];
    const {engine} = await engineOf(workspaceId).catch(() => ({engine:null}));
    const missing = engine ? [...new Set([...starts, ...pins, view.dagFocusNodeId, view.dagTargetNodeId].filter(Boolean).map(String))].filter(id => !engine.node(id)) : [];
    if (missing.length) warnings.push(`그래프에 없는 코드 ${missing.length}개는 열 때 빠집니다: ${missing.slice(0, 10).join(', ')}`);
    if (starts.length > MAX_CARDS) warnings.push(`시작점 ${starts.length}개를 모두 저장했지만, 그림은 카드 ${MAX_CARDS}장까지만 그립니다.`);
    if (starts.length > MAX_SAVED_STARTS) warnings.push(`글(views_read)에는 시작점 앞 ${MAX_SAVED_STARTS}개만 주변 코드까지 적고, 나머지 ${starts.length - MAX_SAVED_STARTS}개는 이름과 위치만 적었습니다.`);
    if (pins.length > MAX_SAVED_PINS) warnings.push(`글에는 핀 앞 ${MAX_SAVED_PINS}개만 코드까지 적고, 나머지 ${pins.length - MAX_SAVED_PINS}개는 이름과 위치만 적었습니다.`);
    return warnings.length ? {warnings} : {};
  }
  // A new name or memo; what the view shows stays as saved.
  // Name, memo and the text written for the view; `text` replaces that text, which stays until the drawing is saved again.
  const MAX_VIEW_TEXT = 200_000;
  handle('views.update', async ({id, name, memo, text}) => {
    const {entry: before, markdown} = await savedEntry(id), title = String(name ?? before.name).trim().slice(0, 200);
    if (!title) throw fail('Give it a name', 'invalid_params');
    if (text !== undefined && String(text).length > MAX_VIEW_TEXT) throw fail(`글은 ${MAX_VIEW_TEXT.toLocaleString()}자까지 적을 수 있습니다.`, 'invalid_params');
    const {v, ...rest} = before, entry = {...rest, name:title, memo:String(memo ?? before.memo ?? '').slice(0, 20_000), updatedAt:Date.now(), ...(text !== undefined && {textEdited:true})};
    const at = markdown.indexOf(TEXT_MARK), shown = text !== undefined ? `${String(text).replace(/\r\n/g, '\n').trim()}\n` : at < 0 ? '' : markdown.slice(at + TEXT_MARK.length).replace(/^\n+/, '');
    await writeSaved(SAVED_FOLDER, entry, savedHead(entry) + shown);
    return {ok:true};
  });
  handle('views.remove', async ({id}) => { await settled(); return {ok:await removeSaved(SAVED_FOLDER, String(id))}; });
  // Which workspace shows a saved view now: its project, or its projects merged again. Says which are closed.
  // `keep: false` finds it without putting its merged set first in the list of projects, as an export does.
  handle('views.open', async ({id, keep = true}) => {
    const {entry} = await savedEntry(id), roots = entry.roots ?? rootsOf(entry.project), open = new Map();
    for (const w of await localWorkspaces()) {
      const root = await realpath(w.path).catch(() => null);
      if (root && roots.includes(root) && !open.has(root)) open.set(root, w.id);
    }
    const closed = roots.filter(root => !open.has(root));
    if (closed.length) throw fail(`Orca에 열려 있지 않은 프로젝트가 있어 열 수 없습니다: ${closed.map(root => path.basename(root)).join(', ')}`);
    return {workspaceId:roots.length === 1 ? open.get(roots[0]) : keep ? await keepMerge(roots) : mergedId([...new Set(roots)].sort()), entry};
  });

  // Notes on code. A merged view names a node `<name>::<id>`; its note is kept with the project that name stands for.
  async function noteRoots(workspaceId) {
    if (!workspaceId || String(workspaceId).startsWith('document:')) throw fail('Open the project itself to write notes');
    if (!workspaceId.startsWith(MERGED)) return [{root:(await resolve(workspaceId)).root, prefix:''}];
    // Named as mergedEngine names them, without building the merged graph: it can be too big to build.
    const roots = [];
    for (const w of await members(workspaceId)) if (await graphFile(w.root).catch(() => null)) roots.push(w.root);
    const names = projectNames(roots.map(root => path.basename(root)));
    return roots.map((root, i) => ({root, prefix:`${names[i]}::`}));
  }
  // A graph built again can give code a new id: the same name in the same file is the same code. Otherwise the note is kept apart.
  async function projectNotes(root) {
    const engine = (await engineFor(root).catch(() => null))?.engine, live = [], orphans = [], all = await readNotes(NOTES_FOLDER, root);
    // Code that already has a note keeps it; a note moving there is kept apart instead.
    const taken = new Set(all.map(note => note.id));
    for (const note of all) {
      // A table the merged projects share has an id of its own there.
      if (!engine || engine.node(note.id)) { live.push({...note, shared:mergedTableOf(engine?.node(note.id))}); continue; }
      const [now, ...more] = note.label && note.file ? engine.find(note.label, note.file) : [];
      if (!now || more.length || taken.has(now)) { orphans.push(note); continue; }
      taken.add(now);
      await writeNote(NOTES_FOLDER, {...note, ...engine.node(now), root, text:note.text});
      await removeNote(NOTES_FOLDER, note.key);
      live.push({...note, id:now});
    }
    return {live, orphans};
  }
  async function notesOf(workspaceId) {
    const notes = {}, orphans = [];
    for (const {root, prefix} of await noteRoots(workspaceId)) {
      const found = await projectNotes(root);
      for (const note of found.live) {
        const id = prefix && note.shared ? note.shared : prefix + note.id, known = notes[id];
        // A note put in the merged view is kept with each project; notes put in each project alone are all shown.
        notes[id] = known && known.text !== note.text ? {text:`${known.text}\n\n${note.text}`, updatedAt:Math.max(known.updatedAt, note.updatedAt)} : known ?? {text:note.text, updatedAt:note.updatedAt};
      }
      for (const note of found.orphans) orphans.push({key:note.key, root, project:path.basename(root), id:note.id, label:note.label, file:note.file, line:note.line ?? null, text:note.text, updatedAt:note.updatedAt});
    }
    return {notes, orphans};
  }
  handle('notes.list', ({workspaceId}) => notesOf(workspaceId));
  handle('notes.set', async ({workspaceId, id, text}) => {
    const value = String(id ?? ''), places = await noteRoots(workspaceId), shared = /^table:(?:\w+\.)?(\w+)$/.exec(value);
    // A table the merged projects share belongs to none of them: the note goes to each project that uses it.
    if (shared && places.length > 1) {
      const holding = [];
      for (const {root} of places) {
        const node = (await engineFor(root).catch(() => null))?.engine.node(`table:${shared[1]}`);
        if (mergedTableOf(node) === value) holding.push({root, node});
      }
      if (!holding.length) throw fail('That code is not in the graph', 'invalid_params');
      for (const {root, node} of holding) await writeNote(NOTES_FOLDER, {...node, root, id:node.id, text});
      return {ok:true};
    }
    const place = places.find(p => value.startsWith(p.prefix));
    const local = place ? value.slice(place.prefix.length) : null, node = place && (await engineFor(place.root))?.engine.node(local);
    if (!node) throw fail('That code is not in the graph', 'invalid_params');
    await writeNote(NOTES_FOLDER, {...node, root:place.root, id:local, text});
    return {ok:true};
  });
  handle('notes.remove', async ({key}) => ({ok:await removeNote(NOTES_FOLDER, key)}));
  // Models from packages outside the project, named by the person with the table each is stored in.
  // backend.py reads them on the next sync and draws the code that uses one to its table.
  const MAX_TABLE_PAIRS = 500;
  handle('tables.map', async ({workspaceId, model, table}) => {
    if (!workspaceId || String(workspaceId).startsWith(MERGED) || String(workspaceId).startsWith('document:')) throw fail('외부 모델은 그 모델을 쓰는 프로젝트 하나에 적어 주세요.', 'invalid_params');
    const {root} = await resolve(workspaceId), {tables, directory} = graphLocation(root);
    let pairs = {};
    try { const read = JSON.parse(await readFile(tables, 'utf8')); if (read && typeof read === 'object' && !Array.isArray(read)) pairs = read; } catch { /* none yet */ }
    if (model === undefined) return {pairs};
    const name = String(model).trim(), value = String(table ?? '').trim();
    if (!/^[A-Za-z_][\w.]*$/.test(name)) throw fail('model은 클래스 이름이나 import 경로입니다: AuditLog, birdview.audit.models.AuditLog', 'invalid_params');
    if (value && !/^\w+$/.test(value)) throw fail('table은 테이블 이름 하나입니다.', 'invalid_params');
    if (value) pairs[name] = value; else delete pairs[name];
    if (Object.keys(pairs).length > MAX_TABLE_PAIRS) throw fail(`외부 모델은 ${MAX_TABLE_PAIRS}개까지 적을 수 있습니다.`, 'invalid_params');
    await mkdir(directory, {recursive:true, mode:0o700});
    const part = `${tables}.${process.pid}`;
    await writeFile(part, JSON.stringify(pairs, null, 1) + '\n', {mode:0o600});
    await rename(part, tables);
    return {pairs};
  });
  // The comments the authors wrote on code, read from its source. Only files inside the project are read.
  const MAX_COMMENT_IDS = 600, MAX_SOURCE_BYTES = 2_000_000;
  const sourceLines = async (root, file) => {
    const at = await realpath(path.join(root, file)).catch(() => null);
    const info = at && at.startsWith(root + path.sep) ? await stat(at) : null;
    // Only plain files: a pipe would never finish reading.
    if (!info?.isFile() || info.size > MAX_SOURCE_BYTES) return null;
    return (await readFile(at, 'utf8')).split(/\r?\n/);
  };
  handle('graph.comments', async ({workspaceId, ids}) => {
    const places = await noteRoots(workspaceId), found = {}, sources = new Map(), graphs = new Map();
    const lines = async (root, file) => {
      const key = `${root}\n${file}`;
      if (!sources.has(key)) sources.set(key, sourceLines(root, file).catch(() => null));
      return sources.get(key);
    };
    let schema;
    const columns = async (name, database) => tableComment(name, database, schema ??= await readSchemaFile());
    for (const id of (Array.isArray(ids) ? ids : []).slice(0, MAX_COMMENT_IDS).map(String)) {
      const place = places.find(p => id.startsWith(p.prefix)), shared = /^table:(?:(\w+)\.)?(\w+)$/.exec(id);
      // A table that merged projects share belongs to none of them: its id says which it is.
      if (!place && shared) { const comment = await columns(shared[2], shared[1] ?? null); if (comment) found[id] = comment; continue; }
      if (place && !graphs.has(place.root)) graphs.set(place.root, engineFor(place.root).catch(() => null));
      const node = place && (await graphs.get(place.root))?.engine.node(id.slice(place.prefix.length));
      if (node?.table) { const comment = await columns(node.label, node.database); if (comment) found[id] = comment; continue; }
      if (!node?.file) continue;
      const text = await lines(place.root, node.file);
      const comment = text && commentAt(text, node.isFile ? null : node.line, node.file, node.label);
      if (comment) found[id] = comment;
    }
    return found;
  });
  // The code of one node, to read in the drawing. Only files inside the project are read.
  handle('graph.code', async ({workspaceId, id}) => {
    const value = String(id ?? ''), place = (await noteRoots(workspaceId)).find(p => value.startsWith(p.prefix));
    const node = place && (await engineFor(place.root).catch(() => null))?.engine.node(value.slice(place.prefix.length));
    if (!node?.file || node.table) throw fail('이 코드는 소스 파일에서 찾을 수 없습니다.');
    const text = await sourceLines(place.root, node.file).catch(() => null);
    if (!text) throw fail(`${node.file}을(를) 읽을 수 없습니다. 지워졌거나 너무 큰 파일입니다.`);
    const code = codeAt(text, node.isFile ? null : node.line, node.file, node.isFile ? null : node.label);
    if (!code) throw fail(`${node.file}에 ${node.line}번째 줄이 없습니다. 그래프를 다시 Sync해 주세요.`);
    return {file:node.file, ...code};
  });

  // How the drawn code differs from the project's main branch: as a pull request would show it, uncommitted edits included.
  const MAX_DIFF_IDS = 1500, MOST_OUTSIDE = 60;
  handle('graph.diff', async ({workspaceId, ids, fetch = true, force = false}) => {
    const places = await noteRoots(workspaceId), wanted = new Map();
    for (const id of (Array.isArray(ids) ? ids : []).slice(0, MAX_DIFF_IDS).map(String)) {
      const place = places.find(p => id.startsWith(p.prefix));
      if (!place) continue;
      if (!wanted.has(place)) wanted.set(place, []);
      wanted.get(place).push(id);
    }
    const projects = [], nodes = {}, files = {};
    for (const [place, list] of wanted) {
      const project = place.prefix ? place.prefix.slice(0, -2) : path.basename(place.root), shown = file => place.prefix ? `${project}/${file}` : file;
      const engine = (await engineFor(place.root).catch(() => null))?.engine;
      const found = list.map(id => ({id, node:engine?.node(id.slice(place.prefix.length))})).filter(({node}) => node?.file && !node.table);
      const drawn = [...new Set(found.map(({node}) => node.file))];
      let compared;
      try { compared = await compareWithMain(place.root, drawn, {fetch:fetch !== false, force:force === true}); }
      catch (error) { projects.push({project, error:error.code === 'action_failed' ? error.message : `Git으로 비교하지 못했습니다: ${String(error.stderr || error.message).trim().split('\n').at(-1)}`}); continue; }
      const texts = new Map();
      for (const file of drawn) {
        const entry = compared.files.get(file), status = compared.changed.find(c => c.path === file)?.status;
        if (!entry && !status) continue;
        const lines = await sourceLines(place.root, file).catch(() => null);
        texts.set(file, lines);
        files[shown(file)] = {status:status === 'A' || entry?.status === 'A' ? 'added' : status === 'R' ? 'renamed' : 'modified', ...(entry?.old && entry.old !== file && {old:entry.old}), removed:entry && lines ? removedFrom(entry, lines) : []};
      }
      for (const {id, node} of found) {
        const change = nodeChange(compared.files.get(node.file), texts.get(node.file), node);
        if (change) nodes[id] = change;
      }
      const outside = compared.changed.filter(c => !drawn.includes(c.path));
      projects.push({project, ref:compared.ref, base:compared.base, branch:compared.branch, ahead:compared.ahead, behind:compared.behind, fetched:compared.fetched, ...(compared.fetchError && {fetchError:compared.fetchError}), total:compared.total, outside:outside.slice(0, MOST_OUTSIDE).map(c => ({path:shown(c.path), status:c.status})), outsideCount:outside.length + (compared.more ? compared.total - compared.changed.length : 0)});
    }
    return {projects, nodes, files};
  });

  // Where a file of the graph is on disk, and which workspace holds it. Only files inside it.
  handle('editor.resolve', async ({workspaceId, sourceFile}) => {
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
    // Orca knows the project by its own path, which can go through a link: a resolved path is not inside it to Orca.
    const worktree = workspace.path ?? workspace.root;
    return {workspaceId:workspace.id, path:path.join(worktree, path.relative(workspace.root, target)), worktree};
  });

  return {handlers, resolve, members, localWorkspaces, focusedId, openedFrom, graphFile, syncer, mergedId, busy:() => working > 0 || syncer.busy()};
}
