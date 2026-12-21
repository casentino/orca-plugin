// Runs the graphify commands the Tools panel offers. Only the ones listed here: the panel sends
// a name and values, never a command line. Nothing here writes inside the project.
import {createHash} from 'node:crypto';
import {access,copyFile,mkdir,mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';

const TOOL_LIMIT_MS = 600_000, MAX_OUTPUT = 100_000;
// graphify's own list leaves out the links backend.py adds, so a dependency would look unused.
const AFFECTS = ['calls','indirect_call','references','imports','imports_from','dynamic_import','re_exports','inherits','extends','implements','uses','mixes_in','embeds','defines','requires',
  'routes_to','depends_on','enqueues','schedules','triggers','sends_signal','related_to','queries','calls_api'].flatMap(relation => ['--relation', relation]);

const AGENTS = ['claude','codex','cursor','gemini','opencode','kilo','aider','amp','copilot','vscode','claw','droid','trae','trae-cn','antigravity','hermes','kiro','pi','devin','codebuddy'];
const PLATFORMS = ['claude','codex','opencode','kilo','aider','copilot','claw','droid','trae','trae-cn','hermes','kiro','pi','codebuddy','antigravity','kimi','minimax','amp','agents','devin','gemini','cursor'];
// Where each model service looks for its key. `claude-cli` uses the account of a Claude folder instead.
const KEYS = {gemini:'GEMINI_API_KEY', claude:'ANTHROPIC_API_KEY', openai:'OPENAI_API_KEY', deepseek:'DEEPSEEK_API_KEY', kimi:'MOONSHOT_API_KEY', ollama:'OLLAMA_API_KEY'};
const depth = {kind:'number', flag:'--depth', min:1, max:6}, graphOf = view => path.join(view, 'graphify-out', 'graph.json');
const given = pairs => Object.fromEntries(Object.entries(pairs).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]));

/**
 * `needs` are the values a tool takes: a symbol by id, a symbol by `file:name`, its label, a file, plain words or an address.
 * `options` may be left out; one with a `flag` is passed on as it is. `asks` marks what changes the project, the home
 * folder or another service: it runs only once confirmed. `at` is where it runs, when not on a copy of the graph.
 * `scan` is for reading the project again in another way. Passwords and keys only ever travel in the environment.
 */
const TOOLS = {
  affected:{needs:{node:'id'}, options:{depth:{kind:'number', min:1, max:6}}, args:v => ['affected', v.node, ...AFFECTS, '--depth', String(v.depth ?? 4)]},
  def:{needs:{node:'name'}, args:v => ['def', v.node]},
  callers:{needs:{node:'name'}, options:{depth}, args:v => ['callers', v.node]},
  callees:{needs:{node:'name'}, args:v => ['callees', v.node]},
  tests:{needs:{node:'name'}, args:v => ['tests', v.node]},
  explain:{needs:{node:'id'}, options:{all:{kind:'flag', flag:'--all'}}, args:v => ['explain', v.node]},
  path:{needs:{node:'id', to:'id'}, options:{undirected:{kind:'flag', flag:'--undirected'}}, args:v => ['path', v.node, v.to]},
  chain:{needs:{node:'name', to:'name'}, args:v => ['chain', v.node, v.to]},
  importers:{needs:{node:'file'}, args:v => ['importers', v.node]},
  outline:{needs:{node:'file'}, args:v => ['outline', v.node]},
  section:{needs:{text:'text'}, options:{chars:{kind:'number', flag:'--max-chars', min:100, max:90_000}}, args:v => ['section', v.text]},
  query:{needs:{text:'text'}, options:{seed:{kind:'id', flag:'--seed'}, depth, budget:{kind:'number', flag:'--budget', min:100, max:50_000}, context:{kind:'text', flag:'--context'}, dfs:{kind:'flag', flag:'--dfs'}}, args:v => ['query', v.text]},
  'god-nodes':{options:{top:{kind:'number', min:1, max:500}}, args:v => ['god-nodes', '--top', String(v.top ?? 30)]},
  cycles:{options:{length:{kind:'number', flag:'--max-length', min:1, max:50}, top:{kind:'number', flag:'--top', min:1, max:500}}, args:() => ['cycles']},
  diagnose:{options:{examples:{kind:'number', flag:'--max-examples', min:0, max:100}}, args:() => ['diagnose', 'multigraph']},
  benchmark:{graph:'last', args:() => ['benchmark']},
  'graph-json':{file:'graphify-out/graph.json', args:null},
  html:{file:'graphify-out/graph.html', options:{limit:{kind:'number', flag:'--node-limit', min:100, max:200_000}}, args:() => ['export', 'html']},
  callflow:{file:'callflow.html', args:(_, view) => ['export', 'callflow-html', '--lang', 'en', '--output', path.join(view, 'callflow.html')]},
  tree:{file:'tree.html', args:(_, view, name) => ['tree', '--output', path.join(view, 'tree.html'), '--label', name]},
  obsidian:{file:'obsidian', args:(_, view) => ['export', 'obsidian', '--dir', path.join(view, 'obsidian')]},
  wiki:{file:'graphify-out/wiki', args:() => ['export', 'wiki']},
  svg:{file:'graphify-out/graph.svg', args:() => ['export', 'svg']},
  graphml:{file:'graphify-out/graph.graphml', args:() => ['export', 'graphml']},
  neo4j:{file:'graphify-out/cypher.txt', args:() => ['export', 'neo4j']},
  falkordb:{file:'graphify-out/cypher.txt', args:() => ['export', 'falkordb']},
  'neo4j-push':{asks:true, needs:{uri:'text'}, options:{user:{kind:'text', flag:'--user'}, password:{kind:'secret'}}, env:v => given({NEO4J_PASSWORD:v.password}), args:v => ['export', 'neo4j', '--push', v.uri]},
  'falkordb-push':{asks:true, needs:{uri:'text'}, options:{user:{kind:'text', flag:'--user'}, password:{kind:'secret'}}, env:v => given({FALKORDB_PASSWORD:v.password}), args:v => ['export', 'falkordb', '--push', v.uri]},

  extract:{scan:v => ({args:[...(v.exclude ?? []).flatMap(p => ['--exclude', p]), ...(v.gitignore ? ['--no-gitignore'] : []), ...(v.cargo ? ['--cargo'] : []), ...(v.workers ? ['--max-workers', String(v.workers)] : [])], env:{}, reset:v.reset === true}),
    options:{exclude:{kind:'list'}, gitignore:{kind:'flag'}, cargo:{kind:'flag'}, workers:{kind:'number', min:1, max:64}, force:{kind:'flag'}, reset:{kind:'flag'}}},
  documents:{asks:true, options:{backend:{kind:'text'}, key:{kind:'secret'}, model:{kind:'text'}, deep:{kind:'flag'}, google:{kind:'flag'}, budget:{kind:'number', min:1000, max:500_000}, parallel:{kind:'number', min:1, max:16}, seconds:{kind:'number', min:10, max:3600}, force:{kind:'flag'}},
    scan:(v, {config, keyOf}) => {
      const backend = v.backend ?? 'claude-cli', own = backend === 'claude-cli', name = own ? null : KEYS[backend] ?? keyOf(backend);
      if (!own && !name) throw refuse('등록되지 않은 AI 서비스입니다. AI 서비스 등록에서 먼저 등록하세요.');
      if (!own && !v.key && backend !== 'ollama') throw refuse('API 키를 넣으세요');
      return {documents:true, args:['--backend', backend, ...(v.model && !own ? ['--model', v.model] : []), ...(v.deep ? ['--mode', 'deep'] : []), ...(v.google ? ['--google-workspace'] : []), ...(v.budget ? ['--token-budget', String(v.budget)] : []), ...(v.parallel ? ['--max-concurrency', String(v.parallel)] : []), ...(v.seconds ? ['--api-timeout', String(v.seconds)] : [])],
        // Reading pictures takes the Read tool; nothing else is allowed.
        env:own ? {CLAUDE_CONFIG_DIR:config, GRAPHIFY_CLAUDE_CLI_MODEL:v.model ?? 'haiku', GRAPHIFY_CLAUDE_CLI_ARGS:'--tools Read --strict-mcp-config --setting-sources ""'} : given({[name]:v.key})};
    }},
  postgres:{asks:true, needs:{host:'text', database:'text', user:'text'}, options:{port:{kind:'number', min:1, max:65_535}, password:{kind:'secret'}},
    scan:v => ({args:['--postgres', ''], env:given({PGHOST:v.host, PGDATABASE:v.database, PGUSER:v.user, PGPORT:v.port, PGPASSWORD:v.password})})},
  // Run by core.mjs itself: it reads the structure of local MySQL databases into databases.json.
  mysql:{asks:true, needs:{user:'text'}, options:{host:{kind:'text'}, port:{kind:'number', min:1, max:65_535}, password:{kind:'secret'}, container:{kind:'text'}, databases:{kind:'list'}}},
  add:{asks:true, at:'project', needs:{url:'url'}, options:{author:{kind:'text', flag:'--author'}, contributor:{kind:'text', flag:'--contributor'}, folder:{kind:'folder', flag:'--dir'}}, args:v => ['add', v.url]},
  recluster:{at:'own', fresh:true, args:(_, {own}) => ['cluster-only', own, '--no-viz', '--no-label']},
  'check-update':{at:'project', silent:'다시 읽어야 할 문서가 표시되어 있지 않습니다.', args:(_, {root}) => ['check-update', root]},

  'save-result':{at:'own', needs:{question:'long', answer:'long'}, options:{node:{kind:'label', flag:'--nodes'}, outcome:{kind:'choice', flag:'--outcome', of:['useful','dead_end','corrected']}, correction:{kind:'long', flag:'--correction'}}, args:(v, {own}) => ['save-result', '--question', v.question, '--answer', v.answer, '--memory-dir', path.join(own, 'memory')]},
  reflect:{at:'own', reads:({own}) => path.join(own, 'LESSONS.md'), options:{days:{kind:'number', flag:'--half-life-days', min:1, max:3650}, least:{kind:'number', flag:'--min-corroboration', min:1, max:100}},
    args:(_, {own, graph}) => ['reflect', '--memory-dir', path.join(own, 'memory'), '--out', path.join(own, 'LESSONS.md'), '--graph', graph]},

  clone:{asks:true, at:'own', needs:{url:'github'}, options:{branch:{kind:'text', flag:'--branch'}}, args:v => ['clone', v.url]},
  'global-list':{at:'own', args:() => ['global', 'list']},
  'global-add':{asks:true, at:'view', options:{tag:{kind:'text'}}, args:(v, {graph, root}) => ['global', 'add', graph, '--as', v.tag ?? path.basename(root)]},
  'global-remove':{asks:true, at:'own', needs:{tag:'text'}, args:v => ['global', 'remove', v.tag]},

  'hook-status':{at:'project', args:() => ['hook', 'status']},
  'hook-install':{asks:true, at:'project', args:() => ['hook', 'install']},
  'hook-uninstall':{asks:true, at:'project', args:() => ['hook', 'uninstall']},
  'agent-install':{asks:true, at:'project', needs:{agent:AGENTS}, args:v => [v.agent, 'install']},
  'agent-uninstall':{asks:true, at:'project', needs:{agent:AGENTS}, args:v => [v.agent, 'uninstall']},
  'skill-install':{asks:true, at:'own', needs:{platform:PLATFORMS}, args:v => ['install', '--platform', v.platform]},
  'skill-uninstall':{asks:true, at:'project', options:{purge:{kind:'flag', flag:'--purge'}}, args:() => ['uninstall']},
  'provider-list':{at:'own', options:{name:{kind:'text'}}, args:v => v.name ? ['provider', 'show', v.name] : ['provider', 'list']},
  'provider-add':{asks:true, at:'own', needs:{name:'text', url:'url', model:'text', key:'variable'}, options:{input:{kind:'number', flag:'--pricing-input', min:0, max:1000}, output:{kind:'number', flag:'--pricing-output', min:0, max:1000}}, args:v => ['provider', 'add', v.name, '--base-url', v.url, '--default-model', v.model, '--env-key', v.key]},
  'provider-remove':{asks:true, at:'own', needs:{name:'text'}, args:v => ['provider', 'remove', v.name]},

  prs:{github:true, options:{number:{kind:'number', min:1, max:10_000_000}, base:{kind:'text', flag:'--base'}}, args:v => v.number ? ['prs', String(v.number)] : ['prs']},
  'prs-conflicts':{github:true, args:() => ['prs', '--conflicts']},
  'prs-worktrees':{github:true, args:() => ['prs', '--worktrees']}
};
export const toolNamed = name => Object.hasOwn(TOOLS, name) ? TOOLS[name] : null;
/** Every tool by name, for the MCP server's list. */
export const toolCatalogue = () => Object.entries(TOOLS);

const refuse = message => Object.assign(Error(message), {code:'invalid_params'});
const SHAPES = {url:/^https?:\/\/[^\s]+$/, github:/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/, variable:/^[A-Z][A-Z0-9_]*$/, folder:/^(?!\/)(?!.*\.\.)[^\s]+$/};
function readValue(kind, rule, sent, find) {
  const {text, id} = sent ?? {}, plainly = typeof text === 'string' ? text.trim() : '';
  const node = ['id', 'name', 'label', 'file'].includes(kind) && typeof id === 'string' ? find(id) : null;
  const named = node?.label.replace(/^\./, '').replace(/\(\)$/, '');
  const value = !node ? plainly : kind === 'id' ? node.id : kind === 'file' ? node.sourceFile ?? '' : kind === 'label' ? named : `${node.sourceFile ? node.sourceFile + ':' : ''}${named}`;
  if (!value) return undefined;
  if (kind === 'flag') return value === '1' ? true : undefined;
  if (kind === 'number') {
    const n = Number(value);
    if (!Number.isInteger(n) || n < rule.min || n > rule.max) throw refuse(`${rule.min}부터 ${rule.max} 사이의 숫자를 넣으세요`);
    return n;
  }
  if (kind === 'choice') { if (!rule.of.includes(value)) throw refuse('That value cannot be used here'); return value; }
  if (kind === 'list') return value.split(/[,\n]/).map(part => readValue('text', null, {text:part}, find)).filter(Boolean);
  // A leading dash would be read as an option; a secret is never on the command line.
  if (value.length > (kind === 'long' ? 8000 : 400) || (kind !== 'secret' && value.startsWith('-')) || (kind === 'long' ? /[\x00-\x08\x0b-\x1f\x7f]/ : /[\x00-\x1f\x7f]/).test(value) || (SHAPES[kind] && !SHAPES[kind].test(value))) throw refuse(kind === 'github' ? 'https://github.com/소유자/저장소 모양으로 넣으세요' : 'That value cannot be used here');
  return value;
}
/** Turns what the panel sent into arguments. `find` looks a symbol id up in the open graph. */
export function readValues(tool, sent, find) {
  const values = {};
  for (const [key, kind] of Object.entries(tool.needs ?? {})) {
    values[key] = Array.isArray(kind) ? readValue('choice', {of:kind}, sent?.[key], find) : readValue(kind, null, sent?.[key], find);
    if (values[key] === undefined) throw refuse('Fill in every field first');
  }
  for (const [key, rule] of Object.entries(tool.options ?? {})) { const value = readValue(rule.kind, rule, sent?.[key], find); if (value !== undefined) values[key] = value; }
  return values;
}
const optionArgs = (tool, values) => Object.entries(tool.options ?? {}).flatMap(([key, {flag, kind}]) => !flag || values[key] === undefined ? [] : kind === 'flag' ? [flag] : [flag, String(values[key])]);
/** Only for one project at a time: these work on its folder, or on the folder kept for it. */
export const single = tool => Boolean(tool.scan || tool.at);

export const plain = text => text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r/g, '');
async function write(file, text) {
  const part = `${file}.${process.pid}.part`;
  await writeFile(part, text, {mode:0o600}); await rename(part, file);
}

/** The graph as the map shows it, backend links and all, in a folder graphify can read and write. */
export async function writeView(folder, {raw, labels, root, stamp}) {
  const out = path.join(folder, 'graphify-out'), mark = path.join(out, '.view');
  const now = createHash('sha256').update(String(stamp)).digest('hex');
  if (await readFile(mark, 'utf8').catch(() => null) === now) return;
  await mkdir(out, {recursive:true, mode:0o700});
  await rm(mark, {force:true});
  await write(path.join(out, 'graph.json'), JSON.stringify(raw));
  await write(path.join(out, '.graphify_labels.json'), JSON.stringify(labels));
  if (root) await write(path.join(out, '.graphify_root'), root);
  await write(mark, now);
}

/** graphify is installed without some of what it can use; says which, and how to add it, instead of a stack trace. */
export function lacking(text) {
  const name = /No module named '([\w.-]+)'/.exec(text)?.[1] ?? /\b([\w-]+) is required for/.exec(text)?.[1] ?? /pip install '?graphifyy\[([\w-]+)\]/.exec(text)?.[1] ?? /pip install ([\w-]+)/.exec(text)?.[1];
  if (!name) return null;
  const part = {psycopg:'psycopg[binary]', postgres:'psycopg[binary]'}[name] ?? name;
  return `graphify에 ${part}가 설치되어 있지 않습니다. 터미널에서 아래 명령을 실행한 뒤 다시 해 보세요.\n\nuv tool install graphifyy --with '${part}' --force`;
}

/** `run(command, args, options)` resolves to `{code, stdout, stderr}`. `own` is the folder kept for the project. */
export async function runTool(tool, {values, view, name, roots, own, run, env}) {
  const graph = graphOf(view), file = tool.file && path.join(view, tool.file);
  // The file is the graph itself, which is there already.
  if (!tool.args) return {ok:true, output:path.basename(file), truncated:false, file};
  const places = {view, own, root:roots[0], graph}, args = [...(tool.at ? tool.args(values, places) : tool.args(values, view, name)), ...optionArgs(tool, values)];
  if (!tool.at) args.push(...(tool.graph === 'last' ? [graph] : ['--graph', graph]));
  const pieces = [];
  let ok = true;
  // Pull requests belong to a repository, so merged projects are asked one by one.
  for (const cwd of tool.github ? roots : [tool.at === 'project' ? roots[0] : tool.at === 'own' ? own : view]) {
    const {code, stdout, stderr} = await run('graphify', args, {cwd, env:{...env, ...tool.env?.(values)}, timeout:TOOL_LIMIT_MS, maxBuffer:50_000_000});
    // 3 and 4 mean "several match" and "nothing matches", and the answer says so.
    const answered = [0, 3, 4].includes(code), text = plain(answered ? stdout + stderr : (stderr || stdout).trim().slice(-1500)).trim();
    ok &&= answered;
    if (!answered && lacking(stderr)) return {ok:false, output:lacking(stderr), truncated:false};
    pieces.push(roots.length > 1 && tool.github ? `[${path.basename(cwd)}]\n${text}` : text);
  }
  if (ok && tool.reads) pieces.unshift(await readFile(tool.reads(places), 'utf8').catch(() => ''));
  // Our own long list of relations, read back.
  const output = pieces.filter(Boolean).join('\n\n').replace(/^Relations: .*\n/m, '') || tool.silent || 'No results';
  return {ok, output:output.slice(0, MAX_OUTPUT), truncated:output.length > MAX_OUTPUT, ...(ok && file && {file})};
}

/** Asks Claude Code to name the communities. It sees up to 12 symbol names from each, and no code. */
export async function nameCommunities({file, directory, config, run, env, known = null}) {
  const work = await mkdtemp(path.join(directory, 'naming-'));
  try {
    const out = path.join(work, 'graphify-out'), copy = path.join(out, 'graph.json');
    await mkdir(out); await copyFile(file, copy);
    if (known) await writeFile(path.join(out, '.graphify_labels.json'), JSON.stringify(known));
    // On a copy: graphify clusters again before naming, which would renumber the graph on screen.
    const {code, stderr} = await run('graphify', ['label', work, '--graph', copy, '--backend=claude-cli', '--model=haiku', '--no-viz', ...(known ? ['--missing-only'] : [])], {
      cwd:work, timeout:TOOL_LIMIT_MS, maxBuffer:50_000_000,
      // No tools, plugins, hooks or project settings: one question, one answer.
      env:{...env, CLAUDE_CONFIG_DIR:config, GRAPHIFY_CLAUDE_CLI_ARGS:'--tools "" --strict-mcp-config --setting-sources ""'}
    });
    const said = plain(stderr);
    // graphify reports success even when Claude did not answer, and falls back to file names.
    if (code !== 0 || /labeling failed|batch \S+ .*failed/.test(said)) {
      throw Error(/authenticat|logged in|login|OAuth/i.test(said) ? `LOGIN:${path.basename(config)}` : said.trim().slice(-600) || 'graphify could not name the communities');
    }
    const labels = JSON.parse(await readFile(path.join(out, '.graphify_labels.json'), 'utf8')), members = new Map();
    for (const n of JSON.parse(await readFile(copy, 'utf8')).nodes) {
      if (!members.has(String(n.community))) members.set(String(n.community), []);
      members.get(String(n.community)).push(String(n.id));
    }
    return [...members].filter(([id]) => typeof labels[id] === 'string').map(([id, list]) => ({name:labels[id], members:list}));
  } finally { await rm(work, {recursive:true, force:true}); }
}

/**
 * Puts saved names on the communities of a newer graph. Each sync can renumber them, so a name
 * follows its symbols: it stays only where most of them still are, and where they are the majority.
 */
export function matchNames(raw, saved) {
  const home = new Map(), sizes = new Map(), labels = {};
  for (const n of raw.nodes) {
    const community = String(n.community ?? n.community_id ?? 'unassigned');
    home.set(String(n.id), community); sizes.set(community, (sizes.get(community) ?? 0) + 1);
  }
  for (const {name, members} of saved) {
    const counts = new Map();
    for (const id of members) if (home.has(id)) counts.set(home.get(id), (counts.get(home.get(id)) ?? 0) + 1);
    for (const [community, n] of counts) if (n * 2 > members.length && n * 2 > sizes.get(community)) labels[community] = name;
  }
  return labels;
}

export const exists = file => access(file).then(() => true, () => false);
