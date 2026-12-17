import {assert,test} from 'orca/testing'
import {execFileSync} from 'node:child_process'
import {chmod,mkdir,mkdtemp,readFile,readdir,realpath,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'

// A stand-in graphify in a home folder of our own: it prints what it was asked, or plays `label`.
const home=await realpath(await mkdtemp(join(tmpdir(),'graph-tools-')))
process.env.HOME=home
process.on('exit',()=>{try{execFileSync('/bin/rm',['-rf',home])}catch{}})
await mkdir(join(home,'.local','bin'),{recursive:true});await mkdir(join(home,'.claude'))
const stub=join(home,'.local','bin','graphify')
await writeFile(stub,`#!/bin/sh
if [ "$1" = label ]; then
  [ -f "$HOME/expired" ] && { echo 'community labeling failed (claude -p exited 1: Failed to authenticate)' >&2; exit 0; }
  echo "$CLAUDE_CONFIG_DIR|$*|$ANTHROPIC_API_KEY" > "$HOME/label-call"
  echo '{"0":"Orders"}' > graphify-out/.graphify_labels.json; exit 0
fi
[ "$1" = cycles ] && { printf 'Traceback: boom' >&2; exit 1; }
[ "$1" = explain ] && { echo 'No node matches'; exit 4; }
printf '\\033[1m%s\\033[0m\\n' "$*"; echo "in $PWD"
`);await chmod(stub,0o755)
const {matchNames,readValues,toolNamed}:any=await import('./tools.mjs')
const {mergeGraphs}:any=await import('./combine.mjs')
const {graphLocation}:any=await import('./location.mjs')
const {default:activate}:any=await import('./worker.mjs')

const graph={nodes:['pay','refund','cart'].map(id=>({id,label:id+'()',source_file:'shop/orders.py',source_location:'L3',community:0,file_type:'code'})),links:[]}
const handlers:any={}
for(const name of ['web','api']){const {file}=graphLocation(join(home,name));await mkdir(join(home,name));await mkdir(dirname(file),{recursive:true});await writeFile(file,JSON.stringify(graph))}
activate({log(){},commands:{register(){}},panels:{handle:(k:string,f:any)=>{handlers[k]=f}},host:{async call(method:string){
  if(method==='workspace.readContext')return {workspaceId:'web'}
  if(method==='workspace.list')return {workspaces:['web','api'].map(id=>({id,name:id,path:join(home,id),branch:null,hostId:'local'}))}
}}})
const run=(tool:string,more={})=>handlers['tools.run']({workspaceId:'web',tool,...more})

test('a picked symbol becomes what each command understands, and options are refused',()=>{
  const find=(id:string)=>id==='1'?{id:'1',label:'.save()',sourceFile:'a/b.py'}:null,picked={node:{text:'x',id:'1'}}
  assert.deepEqual(readValues(toolNamed('affected'),picked,find),{node:'1'})
  assert.deepEqual(readValues(toolNamed('callers'),picked,find),{node:'a/b.py:save'})
  assert.deepEqual(readValues(toolNamed('outline'),picked,find),{node:'a/b.py'})
  assert.deepEqual(readValues(toolNamed('callers'),{node:{text:' save '}},find),{node:'save'})
  for(const text of ['','--graph=/etc/passwd','a\nb','x'.repeat(401)])assert.throws(()=>readValues(toolNamed('callers'),{node:{text}},find))
  for(const name of ['install','hook','extract','constructor'])assert.equal(toolNamed(name),null)
})
test('tools read a copy of the graph outside the project, and say when one fails',async()=>{
  const {view}=graphLocation(join(home,'web')),r=await run('callers',{values:{node:{text:'pay'}}})
  assert.deepEqual(r,{ok:true,output:`callers pay --graph ${join(view,'graphify-out','graph.json')}\nin ${view}`,truncated:false})
  assert.deepEqual(await readdir(join(home,'web')),[])
  assert.equal((await run('explain',{values:{node:{text:'zzz'}}})).ok,true,'no match is an answer')
  const failed=await run('cycles');assert.equal(failed.ok,false);assert.ok(failed.output.includes('boom'))
  assert.ok((await run('prs')).output.endsWith('in '+join(home,'web')))
  assert.equal((await run('graphml')).file,join(view,'graphify-out','graph.graphml'))
  await assert.rejects(handlers['tools.open']({workspaceId:'web',tool:'graphml'}),/gone/)
  await assert.rejects(run('install'));await assert.rejects(handlers['tools.open']({workspaceId:'web',tool:'callers'}))
  const {id}=await handlers['workspaces.merge']({workspaceIds:['web','api']}),merged=await run('prs',{workspaceId:id})
  assert.ok(merged.output.includes('[api]')&&merged.output.includes('[web]'))
})
test('naming needs consent and a known account, gets no API key, and leaves the graph alone',async()=>{
  const {file,directory,names}=graphLocation(join(home,'web')),before=await readFile(file,'utf8')
  await assert.rejects(run('label',{account:'.claude'}));await assert.rejects(run('label',{account:'../x',confirmed:true}))
  process.env.ANTHROPIC_API_KEY='secret'
  await writeFile(join(home,'expired'),'')
  assert.deepEqual(await run('label',{account:'.claude',confirmed:true}),{ok:false,output:'LOGIN:.claude'})
  execFileSync('/bin/rm',[join(home,'expired')])
  assert.equal((await run('label',{account:'.claude',confirmed:true})).ok,true)
  const [config,args,key]=(await readFile(join(home,'label-call'),'utf8')).trim().split('|')
  assert.equal(config,join(home,'.claude'));assert.ok(args.includes('--backend=claude-cli'));assert.equal(key,'')
  assert.equal(await readFile(file,'utf8'),before);assert.ok(names.startsWith(directory))
  assert.deepEqual((await readdir(directory)).filter(n=>n.startsWith('naming-')),[])
  assert.equal((await handlers['graph.summary']({workspaceId:'web'})).communities[0].label,'C0: Orders')
})
test('a name follows its symbols when communities are renumbered, and is dropped when they scatter',()=>{
  const of=(groups:string[])=>({nodes:groups.flatMap((ids,i)=>[...ids].map(id=>({id,community:i})))})
  const saved=[{name:'One',members:['a','b','c']},{name:'Two',members:['d','e']}]
  assert.deepEqual(matchNames(of(['de','abcx']),saved),{0:'Two',1:'One'})
  assert.deepEqual(matchNames(of(['ad','be','c']),saved),{})
  assert.deepEqual(matchNames(of(['abcwxyz']),saved),{})
})
test('every place a merged link was seen keeps its project',()=>{
  const raw={nodes:[{id:'a'},{id:'b'}],links:[{source:'a',target:'b',relation:'calls',source_file:'x.py',also_seen:[{source_file:'x.py',source_location:'L9'}]}]}
  const {raw:merged}=mergeGraphs([{name:'p',root:'/p',raw}])
  assert.deepEqual(merged.links[0].also_seen,[{source_file:'p/x.py',source_location:'L9'}])
})
