import {assert,test} from 'orca/testing'
import {createEngine} from './engine.mjs'
import {layout} from './layout.mjs'
import activate from './worker.mjs'
import {TAB_FOLDER} from './location.mjs'
import {installApp} from './install.mjs'
import {tabFile} from './window.mjs'
import {mkdtemp,readdir,rm,stat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {basename,join} from 'node:path'

const node=(id:string,community:number,source_file:string,extra={})=>({id,label:id+'()',community,source_file,source_location:'L7',file_type:'code',...extra})
const raw=()=>({built_at_commit:'abc',nodes:[node('a',0,'src/a.ts'),node('b',0,'src/b.ts'),node('c',1,'lib/c.py'),node('t',1,'tests/t.test.ts'),node('lonely',2,'lib/z.py')],links:[
  {source:'a',target:'b',relation:'imports'},{source:'b',target:'a',relation:'imports'},{source:'b',target:'c',relation:'calls',confidence:'INFERRED'},{source:'t',target:'a',relation:'calls'}]})

test('summary reports file cycles, inferred cross-community links and facets',()=>{
  const s=createEngine(raw()).summary()
  assert.deepEqual(s.cycles,[{files:['src/a.ts','src/b.ts','src/a.ts'],length:2}])
  assert.deepEqual(s.surprises.map((x:any)=>[x.sourceId,x.targetId]),[['b','c']])
  assert.equal(s.stats.inferredLinks,1)
  assert.deepEqual(s.availableFolders.map((f:any)=>f.id).sort(),['lib','src','tests'])
})
test('type-only imports are not runtime cycles',()=>{
  const r:any=raw();r.links[1].type_only=true
  assert.deepEqual(createEngine(r).summary().cycles,[])
})
test('filters apply to every count',()=>{
  const s=createEngine(raw()).summary({language:'typescript'})
  assert.equal(s.stats.nodes,3);assert.equal(s.stats.links,3);assert.deepEqual(s.surprises,[])
})
test('blast radius walks callers only and honours the inferred switch',()=>{
  const e=createEngine(raw()),ids=(r:any)=>r.nodes.map((n:any)=>n.id).sort()
  assert.deepEqual(ids(e.subgraph({mode:'blast',nodeId:'c',depth:3})),['a','b','c','t'])
  assert.deepEqual(ids(e.subgraph({mode:'blast',nodeId:'c',depth:3,includeInferred:false})),['c'])
})
test('an unconnected path returns both ends and no edge',()=>{
  const r=createEngine(raw()).subgraph({mode:'path',nodeId:'a',targetNodeId:'lonely'})
  assert.deepEqual(r.nodes.map((n:any)=>n.id),['a','lonely']);assert.equal(r.edges.length,0)
})
test('map pages join into the whole graph and stay under the size limit',()=>{
  const nodes=Array.from({length:1500},(_,i)=>node('n'+i,i%9,'src/f'+i+'.ts'))
  const links=Array.from({length:9000},(_,i)=>({source:'n'+i%1500,target:'n'+(i*7+1)%1500,relation:'calls'}))
  const e=createEngine({nodes,links});let cursor:any=null,n=0,l=0,pages=0
  do{const p=e.macroPage({cursor,limit:600});assert.ok(JSON.stringify(p).length<450000);n+=p.nodes.length;l+=p.edges.length;cursor=p.nextCursor;pages++}while(cursor&&pages<100)
  assert.equal(n,1500);assert.equal(l,9000)
})
test('graphs over 5,000 symbols are drawn as communities',()=>{
  const e=createEngine({nodes:Array.from({length:5001},(_,i)=>node('n'+i,i%3,'a.ts')),links:[]})
  assert.equal(e.macroPage({}).mode,'supergraph')
  assert.equal(e.macroPage({communityIds:['1']}).mode,'full')
})
test('related tests are found through callers and endpoints, not through where code sits',()=>{
  const t=(id:string,file:string)=>({...node(id,0,file),label:id})
  const e=createEngine({nodes:[t('save()','a.py'),t('view()','a.py'),t('GET /x','u.py'),t('test_view()','tests/test_a.py'),t('helper()','tests/test_a.py'),t('test_save()','tests/test_b.py'),t('test_a.py','tests/test_a.py'),t('ui.test.ts','ui.test.ts'),t('alone()','b.py')],links:[
    {source:'view()',target:'save()',relation:'calls'},{source:'GET /x',target:'view()',relation:'routes_to'},{source:'test_view()',target:'GET /x',relation:'calls_api',confidence:'INFERRED'},
    {source:'helper()',target:'save()',relation:'calls'},{source:'test_save()',target:'helper()',relation:'calls'},{source:'test_a.py',target:'alone()',relation:'imports_from'},{source:'ui.test.ts',target:'save()',relation:'imports'}]})
  assert.deepEqual(e.nodeDetail('save()').tests.items.map((x:any)=>[x.id,x.hop,x.confidence]),[['ui.test.ts',1,'INFERRED'],['test_save()',2,'EXTRACTED'],['test_view()',3,'INFERRED']])
  assert.equal(e.nodeDetail('alone()').tests.total,0)
  assert.equal(e.nodeDetail('test_save()').tests,undefined)
})
test('a question finds code by its name or comment, and plain searches stay exact',()=>{
  const e=createEngine({nodes:[node('icon_search',0,'api.py'),node('pay',0,'pay.py'),{...node('doc',0,'api.py'),label:'아이콘을 이름으로 검색합니다',file_type:'rationale'},{...node('doc2',0,'pay.py'),label:'주문을 결제합니다',file_type:'rationale'}],links:[
    {source:'doc',target:'icon_search',relation:'rationale_for'},{source:'doc2',target:'pay',relation:'rationale_for'}]}),ids=(query:string)=>e.search({query}).hits.map((h:any)=>h.id)
  assert.deepEqual(ids('아이콘은 어디서 검색해?'),['icon_search'])
  assert.deepEqual(ids('how does the icon search work?'),['icon_search'])
  assert.equal(e.search({query:'결제'}).hits[0].note,'주문을 결제합니다')
  assert.deepEqual(ids('icon_search'),['icon_search']);assert.deepEqual(ids('nothing'),[])
})
test('layout is repeatable and finite, even for links between coincident nodes',()=>{
  const run=()=>layout(6,[[0,1,2],[3,4],[5]],[[0,1],[1,3],[2,2]])
  assert.deepEqual(run(),run())
  assert.ok([...run().x,...run().y].every(Number.isFinite))
})

function host(state:string,focused='w'){
  const handlers:any={},sent:any[]=[]
  activate({log(){},commands:{register(){}},panels:{handle:(n:string,f:any)=>{handlers[n]=f}},host:{async call(method:string,params:any){
    if(method==='workspace.readContext')return {workspaceId:focused}
    if(method==='workspace.list')return {workspaces:[{id:'w',name:'w',path:'/',branch:null,hostId:'local'},{id:'tab',name:'Graph Studio',path:TAB_FOLDER,branch:null,hostId:'local'},{id:'far',name:'far',path:'/',branch:null,hostId:'ssh:box'}]}
    if(method==='agents.list')return {agents:[{terminalId:'t1',agent:'claude',title:'x',state},{terminalId:'sh',agent:null,title:'zsh',state:'done'}]}
    sent.push([method,params]);return {accepted:true}
  }}} as any)
  return {handlers,sent}
}
test('chat reaches idle agents as one clean line, never shells',async()=>{
  const {handlers,sent}=host('done')
  assert.deepEqual((await handlers['chat.targets']({})).map((t:any)=>t.id),['t1'])
  assert.equal((await handlers['chat.send']({targetId:'sh',text:'ls',enter:true})).ok,false)
  await handlers['chat.send']({targetId:'t1',text:'one\r\ntwo\u001b[2J',enter:true})
  assert.deepEqual(sent,[['terminal.sendText',{terminalId:'t1',text:'one two [2J',enter:true}]])
})
test('nothing is typed over a question an agent is asking',async()=>{
  const {handlers,sent}=host('blocked')
  assert.equal((await handlers['chat.send']({targetId:'t1',text:'yes',enter:true})).ok,false)
  assert.equal(sent.length,0)
})
test('remote workspaces are refused',async()=>{
  await assert.rejects(async()=>host('done').handlers['studio.poll']({workspaceId:'far'}))
})
test('an editor document arrives in pieces and is asked for again once forgotten',async()=>{
  const {handlers}=host('done'),id='document:12345678-test',text=JSON.stringify(raw())
  await handlers['studio.document']({id,index:0,total:2,text:text.slice(0,50)})
  await handlers['studio.document']({id,index:1,total:2,text:text.slice(50)})
  assert.equal((await handlers['graph.summary']({workspaceId:id})).stats.nodes,5)
  await assert.rejects(async()=>handlers['graph.search']({workspaceId:'document:unknown-00',query:'a'}),/document_expired/)
})
test('the studio tab is never offered or followed as a project',async()=>{
  assert.deepEqual((await host('done').handlers['workspaces.list']({})).map((w:any)=>w.id),['w'])
  assert.equal((await host('done').handlers['studio.poll']({workspaceId:'w'})).focused,'w')
  assert.equal((await host('done','tab').handlers['studio.poll']({workspaceId:'w'})).focused,null)
})
test('each project gets its own tab file, reused when opened again',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'graph-studio-'))
  try{
    const first=await tabFile('/a','app (feat/x)',folder)
    assert.equal(basename(first),'app (feat-x).graphstudio')
    assert.equal(await tabFile('/a','app (feat/x)',folder),first)
    assert.equal(basename(await tabFile('/b','app (feat/x)',folder)),'app (feat-x) 2.graphstudio')
  }finally{await rm(folder,{recursive:true})}
})
test('the helper scripts are copied whole, with the launcher runnable',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'graph-studio-'))
  try{
    await installApp('1.2.3',folder)
    const names=await readdir(folder)
    for(const name of ['mcp.mjs','window.mjs','location.mjs','open-graph'])assert.equal(names.includes(name),true)
    assert.equal((await stat(join(folder,'open-graph'))).mode&0o111,0o111)
  }finally{await rm(folder,{recursive:true})}
})
