// Runs the graphify commands the Tools panel offers. Only the ones listed here: the panel sends
// a name and values, never a command line. Nothing here writes inside the project.
import {createHash} from 'node:crypto';
import {access,copyFile,mkdir,mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';

const TOOL_LIMIT_MS = 600_000, MAX_OUTPUT = 100_000;
// graphify's own list leaves out the links backend.py adds, so a dependency would look unused.
const AFFECTS = ['calls','indirect_call','references','imports','imports_from','dynamic_import','re_exports','inherits','extends','implements','uses','mixes_in','embeds','defines','requires',
  'routes_to','depends_on','enqueues','schedules','triggers','sends_signal','related_to','queries','calls_api'].flatMap(relation => ['--relation', relation]);

/** `needs` are the values a tool takes: a symbol by id, a symbol by `file:name`, a file, or plain words. */
const TOOLS = {
  affected:{needs:{node:'id'}, args:v => ['affected', v.node, ...AFFECTS, '--depth', '4']},
  callers:{needs:{node:'name'}, args:v => ['callers', v.node]},
  callees:{needs:{node:'name'}, args:v => ['callees', v.node]},
  tests:{needs:{node:'name'}, args:v => ['tests', v.node]},
  explain:{needs:{node:'id'}, args:v => ['explain', v.node]},
  path:{needs:{node:'id', to:'id'}, args:v => ['path', v.node, v.to]},
  chain:{needs:{node:'name', to:'name'}, args:v => ['chain', v.node, v.to]},
  importers:{needs:{node:'file'}, args:v => ['importers', v.node]},
  outline:{needs:{node:'file'}, args:v => ['outline', v.node]},
  query:{needs:{text:'text'}, args:v => ['query', v.text]},
  'god-nodes':{args:() => ['god-nodes', '--top', '30']},
  cycles:{args:() => ['cycles']},
  diagnose:{args:() => ['diagnose', 'multigraph']},
  benchmark:{graph:'last', args:() => ['benchmark']},
  html:{file:'graphify-out/graph.html', args:() => ['export', 'html']},
  callflow:{file:'callflow.html', args:(_, view) => ['export', 'callflow-html', '--lang', 'en', '--output', path.join(view, 'callflow.html')]},
  tree:{file:'tree.html', args:(_, view, name) => ['tree', '--output', path.join(view, 'tree.html'), '--label', name]},
  obsidian:{file:'obsidian', args:(_, view) => ['export', 'obsidian', '--dir', path.join(view, 'obsidian')]},
  wiki:{file:'graphify-out/wiki', args:() => ['export', 'wiki']},
  graphml:{file:'graphify-out/graph.graphml', args:() => ['export', 'graphml']},
  neo4j:{file:'graphify-out/cypher.txt', args:() => ['export', 'neo4j']},
  prs:{github:true, args:() => ['prs']},
  'prs-conflicts':{github:true, args:() => ['prs', '--conflicts']},
  'prs-worktrees':{github:true, args:() => ['prs', '--worktrees']}
};
export const toolNamed = name => Object.hasOwn(TOOLS, name) ? TOOLS[name] : null;

const refuse = message => Object.assign(Error(message), {code:'invalid_params'});
/** Turns what the panel sent into arguments. `find` looks a symbol id up in the open graph. */
export function readValues(tool, given, find) {
  const values = {};
  for (const [key, kind] of Object.entries(tool.needs ?? {})) {
    const {text, id} = given?.[key] ?? {}, node = kind !== 'text' && typeof id === 'string' ? find(id) : null;
    let value = typeof text === 'string' ? text.trim() : '';
    if (node) value = kind === 'id' ? node.id : kind === 'file' ? node.sourceFile ?? '' : `${node.sourceFile ? node.sourceFile + ':' : ''}${node.label.replace(/^\./, '').replace(/\(\)$/, '')}`;
    if (!value) throw refuse('Fill in every field first');
    // A leading dash would be read as an option.
    if (value.length > 400 || value.startsWith('-') || /[\x00-\x1f\x7f]/.test(value)) throw refuse('That value cannot be used here');
    values[key] = value;
  }
  return values;
}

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

/** `run(command, args, options)` resolves to `{code, stdout, stderr}`. */
export async function runTool(tool, {values, view, name, roots, run, env}) {
  const graph = path.join(view, 'graphify-out', 'graph.json'), args = tool.args(values, view, name);
  args.push(...(tool.graph === 'last' ? [graph] : ['--graph', graph]));
  const pieces = [];
  let ok = true;
  // Pull requests belong to a repository, so merged projects are asked one by one.
  for (const cwd of tool.github ? roots : [view]) {
    const {code, stdout, stderr} = await run('graphify', args, {cwd, env, timeout:TOOL_LIMIT_MS, maxBuffer:50_000_000});
    // 3 and 4 mean "several match" and "nothing matches", and the answer says so.
    const answered = [0, 3, 4].includes(code), text = plain(answered ? stdout + stderr : (stderr || stdout).trim().slice(-1500)).trim();
    ok &&= answered;
    pieces.push(roots.length > 1 && tool.github ? `[${path.basename(cwd)}]\n${text}` : text);
  }
  // Our own long list of relations, read back.
  const output = pieces.join('\n\n').replace(/^Relations: .*\n/m, '') || 'No results';
  return {ok, output:output.slice(0, MAX_OUTPUT), truncated:output.length > MAX_OUTPUT, ...(ok && tool.file && {file:path.join(view, tool.file)})};
}

/** Asks Claude Code to name the communities. It sees up to 12 symbol names from each, and no code. */
export async function nameCommunities({file, directory, config, run, env}) {
  const work = await mkdtemp(path.join(directory, 'naming-'));
  try {
    const out = path.join(work, 'graphify-out'), copy = path.join(out, 'graph.json');
    await mkdir(out); await copyFile(file, copy);
    // On a copy: graphify clusters again before naming, which would renumber the graph on screen.
    const {code, stderr} = await run('graphify', ['label', work, '--graph', copy, '--backend=claude-cli', '--model=haiku', '--no-viz'], {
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
