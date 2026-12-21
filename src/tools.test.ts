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
  for(const name of ['install','hook','uninstall','constructor'])assert.equal(toolNamed(name),null)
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
test('options are checked, and passed on only as the command knows them',async()=>{
  const read=(tool:string,v:any)=>readValues(toolNamed(tool),Object.fromEntries(Object.entries(v).map(([k,text])=>[k,{text}])),()=>null)
  assert.deepEqual(read('cycles',{length:'3',top:'',other:'x'}),{length:3})
  for(const v of [{length:'0'},{length:'3.5'},{length:'x'}])assert.throws(()=>read('cycles',v))
  assert.throws(()=>read('agent-install',{agent:'rm'}));assert.throws(()=>read('clone',{url:'https://evil.example/a/b'}));assert.throws(()=>read('clone',{url:'--upload-pack=x'}))
  assert.throws(()=>read('add',{url:'file:///etc/passwd'}));assert.throws(()=>read('add',{url:'https://a.b',folder:'../out'}));assert.throws(()=>read('provider-add',{name:'a',url:'https://a.b',model:'m',key:'a b'}))
  assert.deepEqual(read('extract',{exclude:'a/, b/**'}).exclude,['a/','b/**']);assert.throws(()=>read('extract',{exclude:'a, --force'}))
  assert.ok((await run('query',{values:{text:{text:'pay'},depth:{text:'3'},dfs:{text:'1'}}})).output.startsWith('query pay --depth 3 --dfs --graph '))
})
test('what changes something runs only when confirmed, in the right place, and not on merged projects',async()=>{
  const root=join(home,'web'),{directory}=graphLocation(root)
  for(const tool of ['hook-install','agent-install','skill-install','global-add','documents','neo4j-push'])await assert.rejects(run(tool,{values:{agent:{text:'claude'},platform:{text:'claude'},uri:{text:'bolt://x'}}}),/Confirm/)
  assert.equal((await run('hook-install',{confirmed:true})).output,`hook install\nin ${root}`)
  assert.equal((await run('agent-install',{confirmed:true,values:{agent:{text:'codex'}}})).output,`codex install\nin ${root}`)
  assert.equal((await run('global-list')).output,`global list\nin ${directory}`)
  assert.ok((await run('recluster')).output.startsWith(`cluster-only ${directory} --no-viz --no-label`))
  const {id}=await handlers['workspaces.merge']({workspaceIds:['web','api']});await assert.rejects(run('hook-status',{workspaceId:id}),/하나/)
})
test('passwords and keys stay off the command line',async()=>{
  await writeFile(stub,`#!/bin/sh\necho "$*|$NEO4J_PASSWORD|$PGPASSWORD|$PGHOST|$GEMINI_API_KEY|$CLAUDE_CONFIG_DIR"\n`)
  const pushed=await run('neo4j-push',{confirmed:true,values:{uri:{text:'bolt://h'},user:{text:'me'},password:{text:'-s3cret'}}});assert.ok(pushed.output.endsWith('|-s3cret||||'));assert.ok(!pushed.output.split('|')[0].includes('s3cret'))
  const root=join(home,'api'),pg=await run('postgres',{workspaceId:'api',confirmed:true,values:{host:{text:'db'},database:{text:'d'},user:{text:'u'},password:{text:'pw'}}})
  assert.ok(pg.output.startsWith(`extract ${root} --code-only --out ${graphLocation(root).directory} --postgres |`)&&pg.output.includes('|pw|db|'))
  await assert.rejects(run('documents',{workspaceId:'api',confirmed:true,values:{backend:{text:'gemini'}}}),/API/);await assert.rejects(run('documents',{workspaceId:'api',confirmed:true,account:'.ssh'}),/account/)
  const docs=await run('documents',{workspaceId:'api',confirmed:true,values:{backend:{text:'gemini'},key:{text:'k3y'},deep:{text:'1'}}});assert.ok(docs.output.includes('--backend gemini --mode deep|')&&docs.output.includes('|k3y|')&&!docs.output.includes('--code-only'))
})
test('MySQL structure is read with the password kept off the command line, and kept for every project',async()=>{
  const mysql=join(home,'.local','bin','mysql')
  await writeFile(mysql,`#!/bin/sh
echo "$MYSQL_PWD|$*" >> "$HOME/mysql-call"
case "$*" in *nope*) echo 'mysql: [Warning] Using a password on the command line interface can be insecure.' >&2; echo 'ERROR 1045 (28000): Access denied for user' >&2; exit 1;; esac
case "$*" in *KEY_COLUMN_USAGE*) printf 'shop\\tshop_item\\torder_id\\tshop\\tshop_order\\tid\\n';; *) printf 'shop\\tshop_order\\tid\\tbigint\\tPRI\\nshop\\tshop_item\\torder_id\\tbigint\\tMUL\\n';; esac
`);await chmod(mysql,0o755)
  await assert.rejects(run('mysql',{values:{user:{text:'root'}}}),/Confirm/)
  const done=await run('mysql',{confirmed:true,values:{user:{text:'root'},password:{text:'s3cret'},port:{text:'3307'}}})
  assert.equal(done.ok,true);assert.ok(done.output.startsWith('데이터베이스 1개, 테이블 2개를 읽었습니다: shop'),done.output)
  const calls=(await readFile(join(home,'mysql-call'),'utf8')).trim().split('\n')
  assert.equal(calls.length,2);assert.ok(calls.every(c=>c.startsWith('s3cret|--protocol=TCP -h 127.0.0.1 -P 3307 -u root ')&&!c.split('|')[1].includes('s3cret')))
  const saved=JSON.parse(await readFile(join(home,'.local','share','local-graph-studio','databases.json'),'utf8'))
  assert.deepEqual(Object.keys(saved.databases.shop.tables),['shop_order','shop_item'])
  const refused=await run('mysql',{confirmed:true,values:{user:{text:'nope'}}})
  assert.equal(refused.ok,false);assert.equal(refused.output,'MySQL: ERROR 1045 (28000): Access denied for user')
})
