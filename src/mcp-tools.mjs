// The studio's features as MCP tools. Reads run at once; what changes a project waits for the
// person to allow it in the Graph Studio window. Each call answers within `replyMs`: unfinished work keeps running,
// and the same call made again picks it up.
import {mkdir,realpath,stat,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {approvalState,panelSeen,postNavigation,requestApproval} from './navigation.mjs';
import {toolCatalogue} from './tools.mjs';
import {home} from './location.mjs';

const MAX_TEXT = 40_000;
// Tools that need a password or key, or send the project to Claude, ask for things only the panel can.
const PANEL_ONLY = new Set(['label', 'documents']);
const LENSES = ['features', 'flow', 'dag', 'radar'];

const str = description => ({type:'string', description});
const boundaries = {type:'boolean', description:'Call drawing: boxes that show where FE, BE and DB part, left to right, each named with its role (「BE · api」, 「DB」); a single project gets a box for its code and one for its tables. The role comes from how features_list sorted the project (Django or FastAPI: BE; web or app screens: FE); with both or neither, the box has the name alone.'};
const project = str('Project: its folder path, its title as studio_projects lists it ("app (feat/x)"), or a repository name. Default: the session\'s own project.');
const TOOLS = {
  studio_projects:{description:'Lists the projects Graph Studio can show, with linked worktrees under their repository, and whether each has a graph yet.', properties:{}},
  graph_summary:{description:'Overview of a project\'s graph: size, communities, most connected code, import cycles, surprising links.', properties:{project, language:str('Only this language'), folder:str('Only this folder')}},
  graph_search:{description:'Finds symbols and files by name or in plain words.', properties:{project, query:str('What to look for'), limit:{type:'number'}}, required:['query']},
  graph_node:{description:'One symbol: where it is, what it connects to.', properties:{project, node:str('Symbol id, or a label that is unique')}, required:['node']},
  graph_flow:{description:'What runs from a symbol, step by step (or what leads to it, with up).', properties:{project, node:str('Symbol id or unique label'), up:{type:'boolean'}}, required:['node']},
  graph_path:{description:'The shortest chain of links between two symbols.', properties:{project, from:str('Symbol'), to:str('Symbol')}, required:['from', 'to']},
  graph_community:{description:'The symbols of one community.', properties:{project, community:str('Community id')}, required:['community']},
  graph_context:{description:'A context packet about symbols, ready to reason with.', properties:{project, nodes:{type:'array', items:{type:'string'}}}, required:['nodes']},
  features_list:{description:'The project split into domains, screens and pages.', properties:{project}},
  feature_unit:{description:'One domain, screen or page, with its files. parts keeps only those lists (a big page can be cut at 40000 characters otherwise).', properties:{project, id:str('Id from features_list'), parts:{type:'array', items:{type:'string', enum:['entries', 'own', 'common', 'tests', 'uses', 'usedBy']}}}, required:['id']},
  feature_calls:{description:'Which other domains one domain calls, and through what.', properties:{project, id:str('Id from features_list')}, required:['id']},
  tools_list:{description:'The graphify tools tools_run can run, what each needs, and whether it changes something (then the person is asked first).', properties:{}},
  tools_run:{description:'Runs one graphify tool from tools_list. Values are plain text by name.', properties:{project, tool:str('Tool name'), values:{type:'object', additionalProperties:{type:'string'}}}, required:['tool']},
  graph_sync:{description:'Reads the project again: update (changed files) or extract (everything).', properties:{project, mode:{type:'string', enum:['update', 'extract']}}},
  projects_merge:{description:'Saves several projects as one merged graph.', properties:{projects:{type:'array', items:{type:'string'}}}, required:['projects']},
  views_list:{description:'Views the person (or an agent) saved in Graph Studio, from every project and merged set, newest first: name, memo, lens, projects. With project, only those showing it.', properties:{project}},
  views_read:{description:'A saved view as markdown: its memo and the flow or code it shows, with file:line.', properties:{id:str('Id from views_list')}, required:['id']},
  views_open:{description:'Opens a saved view in the Graph Studio window exactly as it was saved, merging its projects again if it shows several.', properties:{id:str('Id from views_list')}, required:['id']},
  views_save:{description:'Saves a view with a name and memo, to read (views_read) or open (views_open) later; with id, replaces that view instead of making another (same project or merged set only). warnings in the answer say what the drawing or the text leaves out (over 24 cards, 8 starts or 30 pins spelled out) and picks the graph does not have. Any lens: a flow from node (up: to it); a domain (features: one id from features_list); a call drawing (lens dag: node with mode ego or blast, or nodes to draw several starts together, such as the front end and back end of one ticket in a merged project; node + to for a path, community, or several features drawn together); radar. pins adds symbols to the pinned list. The lens is guessed when left out.',
    properties:{project, id:str('Id from views_list, to replace that view'), name:str('Name'), memo:str('What was found'), lens:{type:'string', enum:LENSES}, node:str('Symbol to start at'), nodes:{type:'array', items:{type:'string'}, description:'Several symbols to start at, drawn together (ego or blast)'}, up:{type:'boolean'}, to:str('Second symbol, for a path'),
      mode:{type:'string', enum:['ego', 'blast', 'path', 'community']}, community:str('Community id'), features:{type:'array', items:{type:'string'}, description:'Domain, screen or page ids from features_list'},
      pins:{type:'array', items:{type:'string'}, description:'Symbols to pin'}, columns:{type:'boolean', description:'Call drawing: cards stand in columns by layer, screens on the left to DB tables on the right (tables are always last)'}, boundaries:boundaries, language:str('Only this language'), folder:str('Only this folder')}, required:['name']},
  views_update:{description:'Changes a saved view in place. name, memo and text (its markdown body, as views_read shows under the memo) change only those. The drawing changes in parts: add_starts and remove_starts (call drawing starts), add_pins and remove_pins, mode, to (path end; empty clears it) and columns; the text is then written again for the new drawing. To replace the whole view, views_save with its id.',
    properties:{id:str('Id from views_list'), name:str('New name'), memo:str('New memo'), text:str('New markdown body; replaces the text written for the view'),
      add_starts:{type:'array', items:{type:'string'}, description:'Symbols to draw from as well (call drawing)'}, remove_starts:{type:'array', items:{type:'string'}, description:'Symbols to stop drawing from'},
      add_pins:{type:'array', items:{type:'string'}, description:'Symbols to pin'}, remove_pins:{type:'array', items:{type:'string'}, description:'Symbols to unpin'},
      mode:{type:'string', enum:['ego', 'blast', 'path', 'community']}, to:str('Path end; empty clears it'), columns:{type:'boolean', description:'Call drawing: cards stand in columns by layer'}, boundaries:boundaries}, required:['id']},
  views_export:{description:'Writes a saved call drawing (lens dag) as an SVG file and answers its absolute path, drawn as the Graph Studio window draws the view when it is opened: boxes and their names, moved cards, notes and comments. The window need not be open; the view\'s projects must be open in Orca. path: where to write it (ends in .svg; a relative path is from this session\'s folder); default a file named after the view under ~/.local/share/local-graph-studio/exports.',
    properties:{id:str('Id from views_list'), path:str('Where to write the .svg')}, required:['id']},
  views_delete:{description:'Deletes a saved view. The person allows it in the Graph Studio window first; call again with the same id until it answers.', properties:{id:str('Id from views_list')}, required:['id']},
  tables_map:{description:'Models from a package outside the project (an audit log model from a shared library, say) and the table each is stored in, so the code that uses one is drawn to that table. With model and table, adds or changes one pair; empty table removes it; without model, lists them. Takes effect on the next sync (graph_sync). One project, not a merged set.',
    properties:{project, model:str('Class name as imported (AuditLog), or its dotted import path'), table:str('Table name; empty removes the pair')}},
  notes_list:{description:'Notes the person (or an agent) put on code in Graph Studio, shown on its cards and flow steps: symbol, file and text. orphans are notes whose code is gone from the graph.', properties:{project}},
  notes_set:{description:'Puts a note on a symbol or file node, shown in Graph Studio wherever that code is drawn, merged graphs too. Empty text removes it.', properties:{project, node:str('Symbol id or unique label'), text:str('The note; empty removes it')}, required:['node', 'text']},
  notes_remove:{description:'Removes a note whose code is gone (an orphan from notes_list).', properties:{key:str('key from notes_list orphans')}, required:['key']},
  studio_show:{description:'Shows something in the Graph Studio window: a project, a lens, a symbol, a path (node + to), a community or a feature. Opens the window when it is closed.', properties:{project, lens:{type:'string', enum:LENSES}, node:str('Symbol'), to:str('Second symbol, for a path'), community:str('Community id'), feature:str('Feature id'), language:str('Only this language'), folder:str('Only this folder')}}
};

const later = ms => new Promise(done => setTimeout(done, ms));
const fail = message => Object.assign(Error(message), {shown:true});
const secret = tool => [...Object.values(tool.needs ?? {}), ...Object.values(tool.options ?? {}).map(o => o.kind)].includes('secret');
const offered = ([name, tool]) => !PANEL_ONLY.has(name) && !secret(tool);
// A reply that is already text, such as "call again".
class Reply { constructor(text) { this.text = text; } }
const short = text => text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n… cut at ${MAX_TEXT} characters` : text;

// The call drawing as SVG with no window, built from the window's own code (studio-ui/src/utils/drawing.ts).
const drawSaved = async (...args) => (await import('./view-svg.mjs')).savedViewSvg(...args);
const EXPORTS = path.join(home, 'exports');

export function createTools({studio, stateDirectory, openStudio, version, replyMs = 50_000, pollMs = 500, keepMs = 60_000, svgOf = drawSaved, exportsFolder = EXPORTS, cwd = () => process.cwd()}) {
  const h = studio.handlers, jobs = new Map(), asked = new Map();

  async function projects() { return h['workspaces.list']({}); }
  async function pick(name) {
    const rows = await projects(), titles = () => rows.map(r => r.name).join(', ');
    if (!name) {
      const id = await studio.focusedId();
      const row = rows.find(r => r.id === id);
      if (!row) throw fail(`This session's folder is not a project Orca knows. Name one: ${titles()}`);
      return row;
    }
    const real = path.isAbsolute(name) ? await realpath(name).catch(() => name) : null;
    const byPath = real && (await Promise.all(rows.map(async r => (await realpath(r.path).catch(() => r.path)) === real ? r : null))).find(Boolean);
    const found = byPath ?? rows.find(r => r.id === name) ?? rows.find(r => r.name === name);
    if (found) return found;
    const same = rows.filter(r => r.project === name);
    if (same.length === 1) return same[0];
    if (same.length > 1) throw fail(`"${name}" has several worktrees. Name one: ${same.map(r => r.name).join(', ')}`);
    throw fail(`No project "${name}". Known: ${titles()}`);
  }
  const rootOf = async row => row.id.startsWith('merged:') ? row.id : realpath(row.path);

  async function symbol(workspaceId, name) {
    if (await h['graph.nodeDetail']({workspaceId, id:name})) return name;
    const hits = ((await h['graph.search']({workspaceId, query:name, limit:20}))?.hits ?? []).filter(hit => hit.label === name);
    if (hits.length === 1) return hits[0].id;
    if (hits.length > 1) throw fail(`"${name}" names several symbols. Use an id: ${hits.map(hit => hit.id).join(', ')}`);
    throw fail(`No symbol "${name}". Find it with graph_search.`);
  }

  const PENDING = Symbol('pending');
  const pending = what => new Reply(JSON.stringify({pending:true, message:`${what}. Call this tool again with the same arguments for the result.`}));
  // The job's result, or PENDING once `until` has passed.
  async function settle(job, until) {
    let timer;
    try { return await Promise.race([job, new Promise(done => { timer = setTimeout(() => done(PENDING), Math.max(0, until - Date.now())); })]); }
    finally { clearTimeout(timer); }
  }
  // A call that takes longer than one answer keeps running; the same call made again gets it.
  // A failure is not kept: the next call tries again.
  async function patiently(key, start, until = Date.now() + replyMs) {
    let job = jobs.get(key);
    if (!job) {
      job = start();
      jobs.set(key, job);
      const forget = () => { if (jobs.get(key) === job) jobs.delete(key); };
      job.then(() => setTimeout(forget, keepMs), forget);
    }
    const result = await settle(job, until);
    if (result !== PENDING && jobs.get(key) === job) jobs.delete(key);
    return result;
  }

  // What changes something runs only after the person allows it in the Graph Studio window, and once per allowing:
  // the job is kept with the approval until its result or failure has been handed back.
  // Brings the project's tab forward in the Graph Studio window, opening the window when needed.
  const bringForward = (project, name) => Promise.resolve().then(() => openStudio(project, name)).catch(() => {});
  async function allowed(key, request, start, name) {
    let entry = asked.get(key);
    if (!entry) {
      entry = {token:await requestApproval(request, stateDirectory), job:null};
      asked.set(key, entry);
      if (!await panelSeen(undefined, stateDirectory)) await bringForward(request.project, name);
    }
    const until = Date.now() + replyMs;
    while (!entry.job) {
      const state = await approvalState(entry.token, undefined, stateDirectory);
      if (state === 'allowed') { entry.job = start(); entry.job.catch(() => {}); break; }
      if (state !== 'pending') { asked.delete(key); throw fail(state === 'denied' ? 'The person did not allow this.' : 'Nobody answered in time, so it did not run.'); }
      if (Date.now() >= until) return pending('Waiting for the person to allow it in the Graph Studio window');
      await later(pollMs);
    }
    let result;
    try { result = await settle(entry.job, until); }
    catch (error) { asked.delete(key); throw error; }
    if (result === PENDING) return pending('Still running');
    asked.delete(key);
    return result;
  }

  async function run(name, args) {
    const read = async (key, start) => { const result = await patiently(key, start); return result === PENDING ? pending('Still working') : result; };
    const key = JSON.stringify([name, args]);
    switch (name) {
      case 'studio_projects': {
        const rows = await projects(), mainOf = new Map(rows.filter(r => r.isMain !== false && r.projectId).map(r => [r.projectId, r.name]));
        return {version, projects:rows.map(r => ({name:r.name, path:r.path, branch:r.branch?.replace(/^refs\/heads\//, '') ?? null, hasGraph:r.hasGraph, ...(r.isMain === false && {under:mainOf.get(r.projectId) ?? r.project})}))};
      }
      case 'graph_summary': {
        const row = await pick(args.project);
        return read(key, async () => {
          const s = await h['graph.summary']({workspaceId:row.id, language:args.language, folder:args.folder});
          return {...s, communities:s.communities?.slice(0, 20), gods:s.gods?.slice(0, 15), cycles:s.cycles?.slice(0, 10), surprises:s.surprises?.slice(0, 10)};
        });
      }
      case 'graph_search': { const row = await pick(args.project); return read(key, () => h['graph.search']({workspaceId:row.id, query:String(args.query ?? ''), limit:Number(args.limit) || 20})); }
      case 'graph_node': { const row = await pick(args.project); return read(key, async () => h['graph.nodeDetail']({workspaceId:row.id, id:await symbol(row.id, String(args.node))})); }
      case 'graph_flow': { const row = await pick(args.project); return read(key, async () => h['graph.flow']({workspaceId:row.id, nodeId:await symbol(row.id, String(args.node)), up:args.up === true})); }
      case 'graph_path': { const row = await pick(args.project); return read(key, async () => h['graph.subgraph']({workspaceId:row.id, mode:'path', nodeId:await symbol(row.id, String(args.from)), targetNodeId:await symbol(row.id, String(args.to))})); }
      case 'graph_community': { const row = await pick(args.project); return read(key, () => h['graph.subgraph']({workspaceId:row.id, mode:'community', communityId:String(args.community)})); }
      case 'graph_context': {
        const row = await pick(args.project);
        return read(key, async () => { const ids = []; for (const node of [args.nodes ?? []].flat()) ids.push(await symbol(row.id, String(node))); return h['context.build']({workspaceId:row.id, kind:'pinned', nodeIds:ids}); });
      }
      case 'features_list': { const row = await pick(args.project); return read(key, () => h['features.list']({workspaceId:row.id})); }
      case 'feature_unit': {
        const row = await pick(args.project), parts = Array.isArray(args.parts) && args.parts.length ? new Set(args.parts.map(String)) : null;
        // With parts: the unit's own facts and only the lists asked for.
        const only = unit => !unit || !parts ? unit : Object.fromEntries(Object.entries(unit).filter(([k, v]) => parts.has(k) || v === null || typeof v !== 'object'));
        return read(key, async () => only(await h['features.unit']({workspaceId:row.id, id:String(args.id)})));
      }
      case 'feature_calls': { const row = await pick(args.project); return read(key, () => h['features.calls']({workspaceId:row.id, id:String(args.id)})); }
      case 'tools_list':
        return toolCatalogue().filter(offered).map(([tool, t]) => ({name:tool, needs:t.needs ?? {}, options:Object.fromEntries(Object.entries(t.options ?? {}).map(([k, o]) => [k, o.kind])), changes:Boolean(t.asks || t.scan)}));
      case 'tools_run': {
        const entry = toolCatalogue().find(([tool]) => tool === args.tool);
        if (!entry || !offered(entry)) throw fail(PANEL_ONLY.has(args.tool) || (entry && secret(entry[1])) ? `${args.tool} needs an account, consent or a secret: run it from the Tools panel.` : `Unknown tool "${args.tool}". See tools_list.`);
        const [tool, t] = entry, row = await pick(args.project);
        const values = Object.fromEntries(Object.entries(args.values ?? {}).map(([k, v]) => [k, {text:String(v)}]));
        const start = async () => { for (;;) { const r = await h['tools.run']({workspaceId:row.id, tool, values, confirmed:true}); if (!r?.pending) return r; } };
        // A scan only reads the project into the studio's own folder, as the automatic sync does; what changes the project asks.
        if (!t.asks) return read(key, start);
        return allowed(key, {what:`graphify ${tool}`, project:await rootOf(row), detail:Object.entries(args.values ?? {}).map(([k, v]) => `${k}=${v}`).join(' ')}, start, row.name);
      }
      case 'graph_sync': {
        const row = await pick(args.project), full = args.mode === 'extract';
        // Reads the code into the studio's own folder, as the automatic sync does without asking.
        return read(key, async () => {
          const results = await Promise.all((await studio.members(row.id)).map(w => studio.syncer.sync(w.root, full)));
          const failed = results.find(r => !r.ok);
          if (failed) throw fail(failed.error ?? failed.output ?? 'graphify failed');
          return {ok:true, output:results.map(r => r.output ?? '').join('\n').slice(-2000)};
        });
      }
      case 'projects_merge': {
        const rows = []; for (const name of [args.projects ?? []].flat()) rows.push(await pick(String(name)));
        // A merge is a view over graphs already made: nothing in the projects changes.
        return read(key, () => h['workspaces.merge']({workspaceIds:rows.map(r => r.id)}));
      }
      case 'views_list': return h['views.list'](args.project ? {project:await rootOf(await pick(args.project))} : {});
      case 'views_read': return new Reply((await h['views.get']({id:String(args.id)})).markdown);
      case 'views_open': {
        const {entry} = await h['views.open']({id:String(args.id)});
        await postNavigation({project:entry.project, savedId:String(args.id)}, stateDirectory);
        await bringForward(entry.project, entry.projectName);
        return {opened:String(args.id), name:entry.name, project:entry.projectName};
      }
      case 'views_export': {
        const id = String(args.id ?? '');
        if (!id) throw fail('id is a view id from views_list.');
        let file;
        if (args.path !== undefined && String(args.path).trim()) {
          file = path.resolve(cwd(), String(args.path).trim());
          if (!/\.svg$/i.test(file)) throw fail('path must end in .svg.');
          const folder = await stat(path.dirname(file)).catch(() => null);
          if (!folder?.isDirectory()) throw fail(`No folder ${path.dirname(file)}: make it first, or leave path out.`);
          if ((await stat(file).catch(() => null))?.isDirectory()) throw fail(`${file} is a folder.`);
        }
        // Found where it is open now without putting its merged set first in the list of projects, as opening it would.
        const {workspaceId, entry} = await h['views.open']({id, keep:false});
        if (entry.view?.lens !== 'dag') throw fail(`「${entry.name}」 is not a call drawing (lens dag), the only kind drawn as SVG. views_read gives it as text.`);
        return read(key, async () => {
          const drawn = await svgOf((method, params) => {
            if (!h[method]) throw fail(`Unknown request ${method}`);
            return h[method](params);
          }, workspaceId, entry.projectName ?? '', entry.view);
          if (!file) {
            await mkdir(exportsFolder, {recursive:true, mode:0o700});
            const name = String(entry.name ?? 'view').replace(/[\/\\:*?"<>|\x00-\x1f]+/g, '-').replace(/^[-.\s]+|[-.\s]+$/g, '').slice(0, 80) || 'view';
            file = path.join(exportsFolder, `${name}-${entry.id ?? id}.svg`);
          }
          await writeFile(file, drawn.svg, 'utf8');
          return {path:file, name:entry.name, cards:drawn.cards, boxes:drawn.boxes, bytes:Buffer.byteLength(drawn.svg)};
        });
      }
      case 'views_save': {
        const row = await pick(args.project), features = [args.features ?? []].flat().map(String);
        if (args.lens !== undefined && !LENSES.includes(args.lens)) throw fail(`lens is one of ${LENSES.join(', ')}`);
        const starts = [];
        for (const one of [args.nodes ?? []].flat()) starts.push(await symbol(row.id, String(one)));
        const node = args.node ? await symbol(row.id, String(args.node)) : starts[0] ?? null, to = args.to ? await symbol(row.id, String(args.to)) : null;
        if (starts.length && args.mode && !['ego', 'blast'].includes(args.mode)) throw fail('nodes are drawn with mode ego or blast.');
        for (const id of features) if (!await h['features.unit']({workspaceId:row.id, id})) throw fail(`No domain, screen or page "${id}". See features_list.`);
        const drawing = Boolean(to || args.mode || args.community !== undefined || features.length > 1 || starts.length);
        const lens = args.lens ?? (drawing ? 'dag' : features.length ? 'features' : node ? 'flow' : null);
        if (!lens) throw fail('Say what to save: node, features, community or lens.');
        const mode = args.mode ?? (to ? 'path' : args.community !== undefined || (features.length && !node) ? 'community' : 'ego');
        if (lens === 'flow' && !node) throw fail('A flow needs node.');
        if (lens === 'features' && !features.length) throw fail('The features lens needs features (one id from features_list).');
        if (lens === 'dag' && mode === 'path' && !(node && to)) throw fail('A path needs node and to.');
        if (lens === 'dag' && (mode === 'ego' || mode === 'blast') && !node) throw fail(`${mode} needs node.`);
        if (lens === 'dag' && mode === 'community' && args.community === undefined && !features.length) throw fail('community needs community or features.');
        const pinned = [];
        for (const pin of [args.pins ?? []].flat()) { const id = await symbol(row.id, String(pin)); pinned.push({id, label:(await h['graph.nodeDetail']({workspaceId:row.id, id}))?.label ?? id}); }
        const view = {lens, language:args.language === undefined ? null : String(args.language), folder:args.folder === undefined ? null : String(args.folder),
          featureId:features[0] ?? null, drawnUnitIds:features, selectedNodeId:node, dagMode:mode, dagFocusNodeId:node, dagTargetNodeId:to, dagCommunityId:args.community === undefined ? null : String(args.community), dagStartIds:starts, pinned,
          flow:lens === 'flow' ? {up:args.up === true, toggled:{}, openAll:true} : null,
          cards:lens === 'dag' && (args.columns === true || args.boundaries === true) ? {depth:null, includeInferred:true, targetNodeId:to ?? '', entryIds:[], expanded:[], opened:[], columns:args.columns === true, ...(args.boundaries === true && {boundaries:true})} : null};
        return {...await h['views.save']({workspaceId:row.id, ...(args.id && {id:String(args.id)}), name:String(args.name), memo:String(args.memo ?? ''), view}), lens};
      }
      case 'views_update': {
        const id = String(args.id), list = key => [args[key] ?? []].flat().map(String);
        const drawing = ['add_starts', 'remove_starts', 'add_pins', 'remove_pins'].some(key => list(key).length) || args.mode !== undefined || args.to !== undefined || args.columns !== undefined || args.boundaries !== undefined;
        let warnings = [];
        if (drawing) {
          // The drawing is changed where it is open now: its project, or its projects merged again.
          const {workspaceId, entry} = await h['views.open']({id}), v = structuredClone(entry.view ?? {});
          const ids = async key => { const found = []; for (const one of list(key)) found.push(await symbol(workspaceId, one)); return found; };
          if (args.mode !== undefined && !['ego', 'blast', 'path', 'community'].includes(args.mode)) throw fail('mode is one of ego, blast, path, community.');
          if ((list('add_starts').length || list('remove_starts').length || args.mode !== undefined || args.to !== undefined || args.columns !== undefined || args.boundaries !== undefined) && v.lens !== 'dag') throw fail('add_starts, remove_starts, mode, to, columns and boundaries change a call drawing (lens dag); this view is not one.');
          const gone = new Set(await ids('remove_starts'));
          v.dagStartIds = [...new Set([...(v.dagStartIds ?? []).filter(x => !gone.has(x)), ...await ids('add_starts')])];
          if (gone.has(v.dagFocusNodeId)) v.dagFocusNodeId = v.dagStartIds[0] ?? null;
          if (!v.dagFocusNodeId && v.dagStartIds.length) v.dagFocusNodeId = v.dagStartIds[0];
          if (args.mode !== undefined) v.dagMode = args.mode;
          if (args.to !== undefined) v.dagTargetNodeId = args.to ? await symbol(workspaceId, String(args.to)) : null;
          if (args.to !== undefined && v.cards) v.cards = {...v.cards, targetNodeId:v.dagTargetNodeId ?? ''};
          if (args.columns !== undefined) v.cards = {depth:null, includeInferred:true, targetNodeId:v.dagTargetNodeId ?? '', entryIds:[], expanded:[], opened:[], ...v.cards, columns:args.columns === true};
          if (args.boundaries !== undefined) v.cards = {depth:null, includeInferred:true, targetNodeId:v.dagTargetNodeId ?? '', entryIds:[], expanded:[], opened:[], ...v.cards, boundaries:args.boundaries === true};
          if (v.dagMode === 'path' && !(v.dagFocusNodeId && v.dagTargetNodeId)) throw fail('A path needs a start and to.');
          if ((v.dagMode === 'ego' || v.dagMode === 'blast') && !v.dagFocusNodeId) throw fail('The drawing needs at least one start: add_starts before removing the last.');
          const unpin = new Set(await ids('remove_pins')), pinned = (v.pinned ?? []).filter(p => !unpin.has(p.id));
          for (const pin of await ids('add_pins')) if (!pinned.some(p => p.id === pin)) pinned.push({id:pin, label:(await h['graph.nodeDetail']({workspaceId, id:pin}))?.label ?? pin});
          v.pinned = pinned;
          ({warnings = []} = await h['views.save']({workspaceId, id, name:String(args.name ?? entry.name), memo:String(args.memo ?? entry.memo ?? ''), view:v}));
        }
        if (args.text !== undefined || (!drawing && (args.name !== undefined || args.memo !== undefined)))
          await h['views.update']({id, ...(args.name !== undefined && {name:String(args.name)}), ...(args.memo !== undefined && {memo:String(args.memo)}), ...(args.text !== undefined && {text:String(args.text)})});
        return {ok:true, id, ...(warnings.length && {warnings})};
      }
      case 'views_delete': {
        const id = String(args.id), {entry} = await h['views.get']({id});
        // A view can be the person's own work: they say yes first.
        return allowed(key, {what:`저장한 화면 삭제 「${entry.name}」`, project:entry.project, detail:entry.memo ? String(entry.memo).slice(0, 200) : ''},
          () => h['views.remove']({id}), entry.projectName);
      }
      case 'tables_map': {
        const row = await pick(args.project);
        const {pairs} = await h['tables.map']({workspaceId:row.id, ...(args.model !== undefined && {model:String(args.model), table:String(args.table ?? '')})});
        return {pairs, ...(args.model !== undefined && {next:'graph_sync를 부르면(또는 다음 자동 Sync에서) 선이 생깁니다.'})};
      }
      case 'notes_list': {
        const row = await pick(args.project), {notes, orphans} = await h['notes.list']({workspaceId:row.id}), list = [];
        for (const [id, note] of Object.entries(notes)) {
          const at = await h['graph.nodeDetail']({workspaceId:row.id, id}).catch(() => null);
          list.push({id, label:at?.label ?? id, ...(at?.sourceFile && {file:`${at.sourceFile}${at.sourceLocation ? `:${at.sourceLocation}` : ''}`}), text:note.text});
        }
        return {notes:list, orphans:orphans.map(({key, label, file, text}) => ({key, label, file, text}))};
      }
      case 'notes_set': {
        const row = await pick(args.project);
        return h['notes.set']({workspaceId:row.id, id:await symbol(row.id, String(args.node)), text:String(args.text ?? '')});
      }
      case 'notes_remove': return h['notes.remove']({key:String(args.key)});
      case 'studio_show': {
        const row = await pick(args.project), shown = {project:await rootOf(row)};
        if (args.lens !== undefined && !LENSES.includes(args.lens)) throw fail(`lens is one of ${LENSES.join(', ')}`);
        if (args.node) shown.nodeId = await symbol(row.id, String(args.node));
        if (args.to) { shown.targetNodeId = await symbol(row.id, String(args.to)); shown.dagMode = 'path'; }
        if (args.community !== undefined) { shown.communityId = String(args.community); shown.dagMode = 'community'; }
        if (args.feature) shown.featureId = String(args.feature);
        for (const key of ['language', 'folder']) if (args[key] !== undefined) shown[key] = String(args[key]);
        shown.lens = args.lens ?? (shown.featureId ? 'features' : shown.dagMode ? 'dag' : shown.nodeId ? 'flow' : undefined);
        if (!shown.lens) delete shown.lens;
        await postNavigation(shown, stateDirectory);
        await bringForward(shown.project, row.name);
        return {shown:{...shown, project:row.name}};
      }
      default: throw fail(`Unknown tool ${name}`);
    }
  }

  return {
    list:() => Object.entries(TOOLS).map(([name, {description, properties, required}]) => ({name, description, inputSchema:{type:'object', properties, ...(required && {required})}})),
    async call(name, args = {}) {
      try {
        const result = await run(name, args ?? {});
        return {text:result instanceof Reply ? result.text : short(JSON.stringify(result ?? null))};
      } catch (error) {
        return {text:error.shown ? error.message : `Failed: ${error.message}`, isError:true};
      }
    },
    has:name => Object.hasOwn(TOOLS, name)
  };
}
