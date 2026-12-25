import {assert,test} from 'orca/testing'
import {createEngine} from './engine.mjs'
import {approvalState,panelSeen,postNavigation,requestApproval} from './navigation.mjs'
import {execFileSync} from 'node:child_process'
import {mkdir,mkdtemp,readdir,realpath,rm,stat,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {basename,join} from 'node:path'

// The worker keeps its files under the home folder, so the tests get one of their own.
const home=await realpath(await mkdtemp(join(tmpdir(),'graph-studio-')))
process.env.HOME=home
process.on('exit',()=>{try{execFileSync('/bin/rm',['-rf',home])}catch{}})
const {default:activate}:any=await import('./worker.mjs')
const {TAB_FOLDER}:any=await import('./location.mjs')
const {installApp}:any=await import('./install.mjs')
const {tabFile}:any=await import('./window.mjs')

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
function host(state:string,focused='w',stateDirectory?:string,readable=true){
  const handlers:any={},sent:any[]=[]
  activate({log(){},commands:{register(){}},panels:{handle:(n:string,f:any)=>{handlers[n]=f}},host:{async call(method:string,params:any){
    if(method==='workspace.readContext')return {workspaceId:focused}
    if(method==='terminal.read'){
      if(!readable)throw Object.assign(Error('capability terminal:read is not granted'),{code:'capability_denied'})
      sent.push([method,params]);return {lines:['> question','answer',''],truncated:false}
    }
    if(method==='agent.launch'){sent.push([method,params]);return {terminalId:'new'}}
    if(method==='terminal.focus'){sent.push([method,params]);return {focused:true}}
    if(method==='workspace.list')return {workspaces:[{id:'w',name:'w',path:'/',branch:null,hostId:'local'},{id:'tab',name:'Graph Studio',path:TAB_FOLDER,branch:null,hostId:'local'},{id:'far',name:'far',path:'/',branch:null,hostId:'ssh:box'}]}
    if(method==='agents.list')return {agents:[{terminalId:'t1',agent:'claude',title:'x',state},{terminalId:'sh',agent:null,title:'zsh',state:'done'}]}
    sent.push([method,params]);return {accepted:true}
  }}} as any,{stateDirectory})
  return {handlers,sent}
}
test('chat reaches idle agents as one clean line, never shells',async()=>{
  const {handlers,sent}=host('done')
  assert.deepEqual((await handlers['chat.targets']({})).map((t:any)=>t.id),['t1'])
  assert.equal((await handlers['chat.send']({targetId:'sh',text:'ls',enter:true})).ok,false)
  await handlers['chat.send']({targetId:'t1',text:'one\r\ntwo\u001b[2J',enter:true})
  assert.deepEqual(sent,[['terminal.sendText',{terminalId:'t1',text:'one two [2J',enter:true}]])
})
test('context too long for a terminal is left in a file, and the agent is sent where to read it',async()=>{
  const {handlers,sent}=host('done'),{readFile}=await import('node:fs/promises')
  const long='Trace the flow.\n'+'x'.repeat(9000)
  assert.equal((await handlers['chat.send']({targetId:'t1',text:long,enter:true})).ok,true)
  const [[,{text}]]=sent as any
  assert.ok(text.length<=4096,String(text.length))
  const file=/(\/\S+\.md)/.exec(text)![1]
  assert.equal(await readFile(file,'utf8'),long,'the whole context, newlines kept')
})
test('the answer window reads only agents asked, a fresh one included, and offers the terminal without permission',async()=>{
  const {handlers,sent}=host('done')
  assert.deepEqual(await handlers['chat.read']({terminalId:'t1'}),{ok:true,lines:['> question','answer',''],state:'done',agent:'claude'})
  assert.equal((await handlers['chat.read']({terminalId:'sh'})).reason,'closed','a plain shell is never read')
  assert.equal((await handlers['chat.read']({terminalId:'new'})).reason,'closed')
  await handlers['agent.launch']({agent:'codex',prompt:'hi'})
  assert.equal((await handlers['chat.read']({terminalId:'new'})).ok,true,'an agent just started is read before agents.list knows it')
  assert.equal((await handlers['chat.send']({targetId:'new',text:'more',enter:true})).ok,true,'and can be asked again')
  assert.equal((await handlers['chat.focus']({terminalId:'sh'})).ok,false)
  assert.equal((await handlers['chat.focus']({terminalId:'t1'})).ok,true)
  assert.deepEqual(sent.at(-1),['terminal.focus',{terminalId:'t1'}])
  const denied=host('working','w',undefined,false)
  assert.deepEqual(await denied.handlers['chat.read']({terminalId:'t1'}),{ok:false,reason:'permission',error:'터미널 읽기 권한이 아직 승인되지 않았습니다.',state:'working'})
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
  assert.equal((await handlers['graph.summary']({workspaceId:id})).stats.nodes,4)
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
    // The MCP server runs the studio's features from this copy, scans included.
    for(const name of ['core.mjs','backend.py','features.py'])assert.equal(names.includes(name),true,name)
    assert.equal((await stat(join(folder,'open-graph'))).mode&0o111,0o111)
  }finally{await rm(folder,{recursive:true})}
})
test('linked worktrees are listed under the repository they belong to',async()=>{
  const folder=await realpath(await mkdtemp(join(tmpdir(),'graph-studio-')))
  try{
    const repo=join(folder,'app'),linked=join(folder,'app-feat')
    await mkdir(join(repo,'.git'),{recursive:true});await mkdir(linked);await writeFile(join(linked,'.git'),'gitdir: '+join(repo,'.git','worktrees','feat')+'\n')
    const handlers:any={}
    activate({log(){},commands:{register(){}},panels:{handle:(n:string,f:any)=>{handlers[n]=f}},host:{async call(method:string){
      if(method==='workspace.readContext')return {workspaceId:null}
      if(method==='workspace.list')return {workspaces:[
        {id:'feat',kind:'worktree',name:'feat',project:'app',projectId:'p',path:linked,branch:'refs/heads/feat/x',hostId:'local'},
        {id:'main',kind:'worktree',name:'main',project:'app',projectId:'p',path:repo,branch:'refs/heads/main',hostId:'local'},
        {id:'notes',kind:'folder',name:'notes',project:'notes',projectId:'q',path:folder,branch:null,hostId:null}]}
      return {}
    }}} as any)
    const rows=await handlers['workspaces.list']({})
    assert.deepEqual(rows.map((w:any)=>[w.id,w.projectId,w.isMain]).sort(),[['feat','p',false],['main','p',true],['notes','q',true]])
    const {workspaceTree}=await import('../studio-ui/src/utils/workspace.ts')
    assert.deepEqual(workspaceTree(rows).map((r:any)=>[r.ws.id,r.depth,r.label]),[['main',0,'app (main)'],['feat',1,'feat/x'],['notes',0,'notes']])
    assert.deepEqual(workspaceTree(rows.filter((w:any)=>w.id!=='main')).map((r:any)=>r.kind==='project'?['heading',r.label]:[r.ws.id,r.depth]),[['heading','app'],['feat',1],['notes',0]])
  }finally{await rm(folder,{recursive:true})}
})
test('an agent\'s request reaches the sidebar panel, whatever project it shows',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'graph-studio-state-'))
  try{
    const {handlers}=host('done','w',dir)
    await postNavigation({project:'/',lens:'flow',nodeId:'n'},dir)
    await handlers['studio.poll']({workspaceId:'w'})
    // A tab of its own is not the sidebar panel.
    assert.equal(await panelSeen(undefined,dir),false)
    const {request}=await handlers['studio.poll']({workspaceId:'other',agents:true})
    assert.equal(request.payload.workspaceId,'w');assert.equal(request.payload.lens,'flow');assert.equal(request.payload.nodeId,'n')
    assert.equal(typeof request.at,'number')
    assert.equal(await panelSeen(undefined,dir),true)
    await postNavigation({project:'/nowhere',lens:'flow'},dir)
    assert.equal((await handlers['studio.poll']({workspaceId:'w',agents:true})).request,null)
  }finally{await rm(dir,{recursive:true})}
})
test('the panel lists what an agent asks to do, and its answer is kept',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'graph-studio-state-'))
  try{
    const {handlers}=host('done','w',dir)
    const token=await requestApproval({what:'Sync',project:'/',detail:'graphify extract'},dir)
    const {approvals}=await handlers['studio.poll']({workspaceId:'w',agents:true})
    assert.deepEqual(approvals.map((a:any)=>[a.token,a.what]),[[token,'Sync']])
    assert.deepEqual(await handlers['approvals.answer']({token,allow:true}),{ok:true})
    assert.equal(await approvalState(token,undefined,dir),'allowed')
  }finally{await rm(dir,{recursive:true})}
})
test('a panel that was just opened shows the request that opened it, but not an old one',async()=>{
  const {requestToApply}=await import('../studio-ui/src/utils/agentRequest.ts')
  const now=Date.now()
  assert.equal(requestToApply(undefined,{token:'a',at:now-5_000},now),true)
  // The window was hidden: the first poll comes long after the panel loaded, and still shows it.
  assert.equal(requestToApply(undefined,{token:'a',at:now+600_000},now),true)
  assert.equal(requestToApply(undefined,{token:'a',at:now-60_000},now),false)
  assert.equal(requestToApply('a',{token:'a',at:now},now),false)
  assert.equal(requestToApply('a',{token:'b',at:now-60_000},now),true)
  assert.equal(requestToApply('a',null,now),false)
})
test('a tab in the Graph Studio window shows only what an agent asked for its own project',async()=>{
  const {requestToApply}=await import('../studio-ui/src/utils/agentRequest.ts')
  const now=Date.now(),asked=(workspaceId:string)=>({token:'b',at:now,payload:{workspaceId}})
  assert.equal(requestToApply('a',asked('mine'),now,'mine'),true)
  assert.equal(requestToApply('a',asked('other'),now,'mine'),false)
  assert.equal(requestToApply(undefined,asked('other'),now,'mine'),false)
  // Before the tab knows its project it takes nothing.
  assert.equal(requestToApply('a',asked('mine'),now,null),false)
})

test('the saved list filters by words and project, and never shows a view the filter hides',async()=>{
  const {filterSaved,pickSaved}=await import('../studio-ui/src/utils/saved.ts')
  const e=(id:string,name:string,project:string,roots:string[],memo='')=>({id,name,memo,project,projectName:'x',roots,lens:'flow',createdAt:1,updatedAt:1})
  const list=[e('1','checkout','/a',['/a'],'pay step'),e('2','both','merged:%2Fa,%2Fb',['/a','/b']),e('3','other','/b',['/b'])]
  assert.deepEqual(filterSaved(list,'PAY','').map((v:any)=>v.id),['1'])
  assert.deepEqual(filterSaved(list,'','/a').map((v:any)=>v.id),['1','2'])
  assert.deepEqual(filterSaved(list,'','merged:%2Fa,%2Fb').map((v:any)=>v.id),['2'])
  const shown=filterSaved(list,'','/b')
  assert.equal(pickSaved(shown,'1')?.id,'2')
  assert.equal(pickSaved(shown,'3')?.id,'3')
  assert.equal(pickSaved([],'3'),null)
})

test('the answer window joins what the terminal wrapped, keeps items and tables apart, and drops the input box',async()=>{
  const {answerBlocks,answerLines}=await import('../studio-ui/src/utils/answerWindow.ts')
  // The terminal is 87 columns wide, Korean taking two each; the first list item filled it.
  const w=87
  const lines=[
    '⏺ 다운로드 흐름은 이렇습니다.',
    '',
    '  - report_file_key가 이미 있으면 이 훅을 쓰지 않고 downloadFromKey로 바로 받습니다. 그',
    '    다음은 없습니다.',
    '  - 없으면 downloadWithPolling을 부릅니다.',
    '    1. 응답의 download_event_id가 들어갑니다.',
    '  ┌──────┬──────┐',
    '  │ 경로 │ 방식 │',
    '  └──────┴──────┘',
    '  '+'x'.repeat(w-2),
    '  끝.',
    '',
    '─'.repeat(w),
    '> ',
    '─'.repeat(w),
    '  ? for shortcuts',
    ...Array.from({length:12},(_,i)=>`  📊 status ${i} ██░░`),
    ''
  ]
  const kept=answerLines(lines)
  assert.equal(kept[kept.length-1],'  끝.')
  const blocks=answerBlocks(kept)
  assert.deepEqual(blocks.map((b:any)=>b.kind),['text','gap','text','text','text','pre','text'])
  assert.deepEqual(blocks[0],{kind:'text',indent:0,marker:'⏺',text:'다운로드 흐름은 이렇습니다.'})
  assert.equal(blocks[2].text,'report_file_key가 이미 있으면 이 훅을 쓰지 않고 downloadFromKey로 바로 받습니다. 그 다음은 없습니다.')
  assert.equal(blocks[2].marker,'-')
  assert.equal(blocks[3].text,'없으면 downloadWithPolling을 부릅니다.')
  assert.equal(blocks[4].marker,'1.')
  assert.equal(blocks[4].indent,4)
  assert.equal(blocks[5].text,'  ┌──────┬──────┐\n  │ 경로 │ 방식 │\n  └──────┴──────┘')
  // A line cut at the last column broke a word, so nothing goes between the halves.
  assert.equal(blocks[6].text,'x'.repeat(w-2)+'끝.')
  // Short output is shown line by line: it cannot tell a wrapped line from a short one.
  assert.deepEqual(answerBlocks(['a b c','  d']).map((b:any)=>b.text),['a b c','d'])
})

test('a merged drawing lays out each repository alone, even just one, then puts the callers of an API left of what answers it',async()=>{
  const {repoOf,repoParts,repoRoot,joinRepos}=await import('../studio-ui/src/utils/repos.ts')
  assert.equal(repoOf('fe/apps/a.ts'),'fe')
  const child=(id:string)=>({id,width:296,height:80})
  const edge=(id:string,from:string,to:string)=>({id,sources:[`out|${from}|r`],targets:[`in|${to}|r`],fromFile:from,toFile:to})
  const children=['cms/v.py','fe/a.ts','fe/b.ts','api/u.py'].map(child)
  const edges=[edge('l0','fe/b.ts','fe/a.ts'),edge('l1','fe/a.ts','cms/v.py'),edge('l2','cms/v.py','fe/b.ts')]
  assert.deepEqual(repoParts(children.slice(1,3),edges,{})!.map((p:any)=>[p.repo,p.graph.edges.map((e:any)=>e.id)]),[['fe',['l0']]],'merged, one repository still shows which one it is')
  assert.equal(repoParts([],edges,{}),null)
  const parts=repoParts(children,edges,{'elk.direction':'RIGHT'})!
  assert.deepEqual(parts.map((p:any)=>[p.repo,p.graph.children.map((c:any)=>c.id),p.graph.edges.map((e:any)=>e.id)]),[['cms',['cms/v.py'],[]],['fe',['fe/a.ts','fe/b.ts'],['l0']],['api',['api/u.py'],[]]])
  assert.match(parts[0].graph.layoutOptions['elk.padding'],/top=/)
  const laid=parts.map((p:any,i:number)=>({repo:p.repo,laid:{id:p.repo,width:300+i,height:100+i,children:p.graph.children.map((c:any,k:number)=>({...c,x:18,y:34+k*90}))}}))
  const links=[{fromFile:'fe/a.ts',toFile:'cms/v.py',relation:'calls_api'},{fromFile:'cms/v.py',toFile:'fe/b.ts',relation:'calls'},{fromFile:'fe/b.ts',toFile:'fe/a.ts',relation:'calls'}]
  const root=repoRoot([...laid,{repo:'DB',laid:{id:'DB',width:300,height:90,children:[]}}],links,{'elk.direction':'RIGHT'})
  const of=(id:string)=>root.children.find((c:any)=>c.id===id)
  const column=(id:string)=>of(id).layoutOptions['elk.partitioning.partition']
  assert.equal(root.layoutOptions['elk.partitioning.activate'],'true')
  assert.equal(root.layoutOptions['elk.separateConnectedComponents'],'false','boxes no line joins still stand in their columns, not stacked')
  assert.equal(column('repo:fe'),'0','what calls an API is drawn first, on the left')
  assert.equal(column('repo:api'),'1');assert.equal(column('repo:cms'),'2');assert.equal(column('repo:DB'),'3','the tables every repository uses, last')
  assert.deepEqual([of('repo:cms').width,of('repo:fe').height],[300,101])
  assert.deepEqual(root.edges.map((e:any)=>`${e.sources[0]}>${e.targets[0]}`).sort(),['repo:cms>repo:fe','repo:fe>repo:cms'])
  const {places,boxes}=joinRepos(laid,{id:'root',children:[{id:'repo:fe',x:10,y:20},{id:'repo:cms',x:500,y:0},{id:'repo:api',x:500,y:200}]})
  assert.deepEqual(places.get('fe/b.ts'),{x:28,y:144,height:80})
  assert.deepEqual(places.get('cms/v.py'),{x:518,y:34,height:80})
  assert.deepEqual(boxes.find((b:any)=>b.repo==='fe'),{repo:'fe',x:10,y:20,width:301,height:101})
})

test('tables stand in the last column; the other cards by layer only when asked',async()=>{
  const {columnOf}=await import('../studio-ui/src/utils/columns.ts')
  const card=(layer:string|null,tables=false)=>({id:'x',file:'f',layer,group:null,focus:false,further:null,rows:[],more:[],...(tables&&{tables:true})})
  assert.deepEqual([columnOf(card('화면'),false),columnOf(card('DB 테이블',true),false)],[0,9])
  assert.deepEqual(['화면','API 호출','처리','서비스','저장소','모델',null].map(l=>columnOf(card(l),true)),[0,3,4,6,7,8,5])
})
test('a card dragged moves alone, a box dragged takes its cards, and a box grows to hold a card taken out of it',async()=>{
  const {dragTo,boxAround,movedTo}=await import('../studio-ui/src/utils/moves.ts')
  const files=['fe/a.ts','fe/b.ts','api/c.py']
  let moves=dragTo({},'fe/a.ts',{x:10,y:10},{x:40,y:15},files)
  assert.deepEqual(moves,{'fe/a.ts':{x:30,y:5}})
  moves=dragTo(moves,'repo:fe',{x:0,y:0},{x:100,y:0},files)
  assert.deepEqual(moves,{'fe/a.ts':{x:130,y:5},'repo:fe':{x:100,y:0},'fe/b.ts':{x:100,y:0}},'the other repository stays')
  assert.deepEqual(movedTo({x:10,y:10},moves,'fe/a.ts'),{x:140,y:15})
  assert.equal(dragTo(moves,'fe/b.ts',{x:3,y:3},{x:3,y:3},files),moves,'a click is no move')
  const box={repo:'fe',x:0,y:0,width:300,height:200}
  assert.deepEqual(boxAround(box,{},[{id:'fe/a.ts',x:20,y:40,width:100,height:50}]),box)
  assert.deepEqual(boxAround(box,{},[{id:'fe/a.ts',x:400,y:40,width:100,height:50},{id:'api/c.py',x:900,y:900,width:10,height:10}]),{repo:'fe',x:0,y:0,width:518,height:200})
})
test('boundaries: a project\'s role comes from how its features were sorted, the tables get a box, and FE, BE and DB stand left to right',async()=>{
  const {rolesOf,keyOfCards,boxLabel,repoRoot}=await import('../studio-ui/src/utils/repos.ts')
  const {dragTo,boxAround}=await import('../studio-ui/src/utils/moves.ts')
  const area=(project:string,kind:string)=>({project,kind})
  const roles=rolesOf([area('api','django'),area('web','web'),area('web','library'),area('mono','django'),area('mono','web'),area('lib','library'),area('svc','fastapi'),area('app','ios')])
  assert.deepEqual([...roles].sort(),[['api','BE'],['app','FE'],['svc','BE'],['web','FE']],'a project of both, or only shared code, gets no role')
  assert.deepEqual([boxLabel('api',roles),boxLabel('mono',roles),boxLabel('DB',roles),boxLabel('api')],['BE · api','mono','DB','api'])
  const cards=[{file:'shop/views.py'},{file:'DB/main/orders',tables:true},{file:'DB/notes.py'}]
  const single=keyOfCards(cards,'shop')
  assert.deepEqual(cards.map(c=>single(c.file)),['shop','DB','shop'],'one project: its code in its box, a file in a DB folder too; tables apart')
  const merged=keyOfCards([{file:'web/a.ts'},{file:'DB/orders',tables:true}],null)
  assert.deepEqual([merged('web/a.ts'),merged('api/v.py'),merged('DB/orders')],['web','api','DB'])
  const laid=(repo:string)=>({repo,laid:{id:repo,width:100,height:100,children:[]}})
  const links=[{fromFile:'api/v.py',toFile:'svc/s.py',relation:'calls_api'},{fromFile:'web/a.ts',toFile:'api/v.py',relation:'calls_api'}]
  const root=repoRoot(['DB','svc','api','web'].map(laid),links,{},merged,roles)
  const column=(id:string)=>root.children.find((c:any)=>c.id===id).layoutOptions['elk.partitioning.partition']
  assert.deepEqual(['repo:web','repo:api','repo:svc','repo:DB'].map(column),['0','2','2','3'],'a BE calling another BE stays with the BEs')
  assert.equal(repoRoot(['api','svc'].map(laid),links,{},merged).children.find((c:any)=>c.id==='repo:api').layoutOptions['elk.partitioning.partition'],'1','without roles, as before: it calls and answers, so it stands between')
  const one=repoRoot([laid('shop'),laid('DB')],[{fromFile:'shop/views.py',toFile:'DB/main/orders',relation:'queries'}],{},single,new Map([['shop','BE']]))
  assert.deepEqual(one.edges.map((e:any)=>`${e.sources[0]}>${e.targets[0]}`),['repo:shop>repo:DB'],'the line from code to its tables crosses from one box to the other')
  const files=cards.map(c=>c.file)
  assert.deepEqual(dragTo({},'repo:DB',{x:0,y:0},{x:10,y:0},files,single),{'repo:DB':{x:10,y:0},'DB/main/orders':{x:10,y:0}},'a box takes its own cards along')
  const box={repo:'shop',label:'BE · shop',x:0,y:0,width:100,height:100}
  assert.deepEqual(boxAround(box,{},[{id:'DB/notes.py',x:200,y:40,width:50,height:40}],single),{...box,width:268},'its name stays as it grows')
})
test('a box goes by its repository\'s name, not its worktree folder, and SVG text is cut to its card with an ellipsis',async()=>{
  const {boxLabel}=await import('../studio-ui/src/utils/repos.ts')
  const roles=new Map([['shop-123-view','BE' as const]])
  assert.equal(boxLabel('shop-123-view',roles,{'shop-123-view':'shop'}),'BE · shop')
  assert.equal(boxLabel('web',undefined,{}),'web')
  const {fitText,fitWidth}=await import('../studio-ui/src/utils/fitText.ts')
  assert.equal(fitText('short',200,11),'short')
  const korean='주문 상태를 확인하고 결제가 끝났는지 알려 주는 함수입니다. 실패하면 다시 시도합니다.'
  const cut=fitText(korean,268,11)
  assert.equal(cut.endsWith('…'),true);assert.ok(fitWidth(cut,11)<=268,'within the card');assert.ok(cut.length<30,'Korean counts wide')
  assert.ok(fitText('a'.repeat(60),268,11).length>30,'Latin counts narrow')
})
test('a saved call drawing is drawn as SVG with no window: boxes named by role, tables apart, moved cards where they were left',async()=>{
  // The built file the MCP server loads (npm run build), from studio-ui/src/utils/drawing.ts.
  const {savedViewSvg}=await import('./view-svg.mjs')
  const row=(id:string,label:string)=>({id,label,owner:null,line:1,addresses:[]})
  const result={cards:[
    {id:'v',file:'orders/views.py',layer:'처리',group:null,focus:true,further:null,rows:[row('get','.get()')],more:[]},
    {id:'DB/orders',file:'DB/orders',layer:'DB 테이블',group:null,focus:false,further:null,tables:true,columns:[{name:'id',type:'int',pk:true}],columnCount:1,rows:[row('DB/orders','orders')],more:[]}],
    links:[{from:'get',fromFile:'orders/views.py',to:'DB/orders',toFile:'DB/orders',relation:'queries',inferred:false,at:null,times:1}],inner:[],hidden:0}
  const asked:any[]=[]
  const ask=async(method:string,params:any)=>{
    asked.push([method,params])
    if(method==='features.list')return {areas:[{id:'0/a0',name:'shop',kind:'django',project:'shop',folder:''}],units:[],missing:[]}
    if(method==='graph.cards')return result
    if(method==='graph.comments')return {get:'Reads the orders'}
    if(method==='notes.list')return {notes:{get:{text:'look here',updatedAt:1}},orphans:[]}
    throw Error('not asked for: '+method)
  }
  const view:any={lens:'dag',language:null,folder:null,featureId:null,drawnUnitIds:[],selectedNodeId:null,dagMode:'ego',dagFocusNodeId:'get',dagStartIds:[],dagTargetNodeId:null,dagCommunityId:null,pinned:[],flow:null,
    cards:{depth:2,includeInferred:false,targetNodeId:'',entryIds:[],expanded:[],opened:[],columns:true,boundaries:true,moves:{'repo:DB':{x:40,y:0}}}}
  const drawn=await savedViewSvg(ask,'w1','shop (main)',view)
  assert.deepEqual(drawn.boxes,['BE · shop','DB']);assert.equal(drawn.cards,2)
  assert.deepEqual(asked.find(([m])=>m==='graph.cards')[1],{workspaceId:'w1',mode:'ego',includeInferred:false,expanded:[],nodeId:'get',targetNodeId:undefined,depth:2},'asked as the window asks')
  for(const text of ['BE · shop','>DB</text>','views.py','>get()<','Reads the orders','look here','PK id'])assert.equal(drawn.svg.includes(text),true,text)
  const at=(name:string,svg=drawn.svg)=>Number(new RegExp(`<g transform="translate\\(([-\\d.]+) [-\\d.]+\\)"><rect[^>]*/><text[^>]*>${name}<`).exec(svg)?.[1])
  assert.equal(at('DB')>at('BE · shop'),true,'the tables stand right of the code')
  const plain=await savedViewSvg(ask,'w1','shop (main)',{...view,cards:{...view.cards,boundaries:false,moves:undefined}})
  assert.deepEqual(plain.boxes,[],'one project without boundaries has no boxes, as before')
  await assert.rejects(savedViewSvg(ask,'w1','shop',{...view,lens:'flow'}),/lens dag/)
  // A long comment: every line in the SVG and the card taller, or two lines when the view kept it folded.
  const said=Array.from({length:8},(_,i)=>`step ${i} of the order`).join('\n')
  const askLong=async(method:string,params:any)=>method==='graph.comments'?{get:said}:ask(method,params)
  const cardHeight=(svg:string)=>Number(/translate\([-\d.]+ [-\d.]+\)"><rect width="[\d.]+" height="([\d.]+)"[^>]*stroke="#0284c7"/.exec(svg)?.[1])
  const full=await savedViewSvg(askLong,'w1','shop',view)
  for(let i=0;i<8;i++)assert.equal(full.svg.includes(`step ${i} of the order`),true,`line ${i}`)
  const shut=await savedViewSvg(askLong,'w1','shop',{...view,cards:{...view.cards,folded:['comment:get']}})
  assert.equal(shut.svg.includes('step 0 of the order'),true)
  assert.equal(shut.svg.includes('step 5 of the order'),false,'folded: the rest left out')
  assert.match(shut.svg,/step 1 of the order…/)
  assert.ok(cardHeight(full.svg)-cardHeight(shut.svg)>=6*14,`the card grows: ${cardHeight(full.svg)} ${cardHeight(shut.svg)}`)
  // Merged, with no line between the front end and the back end: still FE | BE | DB, each by its repository's name.
  const two={...result,cards:[...result.cards.map((c:any)=>c.tables?c:{...c,file:'shop-1-view/orders/views.py'}),
    {id:'p',file:'web-2/pages/Pay.tsx',layer:'화면',group:null,focus:false,further:null,rows:[row('pay','Pay()')],more:[]}],
    links:[{...result.links[0],fromFile:'shop-1-view/orders/views.py'}]}
  const askTwo=async(method:string,params:any)=>method==='features.list'?{areas:[{project:'shop-1-view',kind:'django'},{project:'web-2',kind:'web'}],units:[],missing:[],repos:{'shop-1-view':'shop','web-2':'web'}}:method==='graph.cards'?two:ask(method,params)
  const merged=await savedViewSvg(askTwo,'merged:a,b','shop + web',view)
  assert.deepEqual(merged.boxes.slice().sort(),['BE · shop','DB','FE · web'])
  const fe=at('FE · web',merged.svg),be=at('BE · shop',merged.svg),db=at('DB',merged.svg)
  assert.ok(fe<be&&be<db,`left to right: ${fe} ${be} ${db}`)
})
test('a line goes around a card in its way, not under it, and lines sharing a lane stand apart',async()=>{
  const {routeWires,roundedPath,CLEARANCE}=await import('../studio-ui/src/utils/route.ts')
  const cards=[{x:0,y:0,width:100,height:200},{x:300,y:50,width:100,height:100},{x:600,y:0,width:100,height:200}]
  const wires=[{id:'a',from:{x:100,y:100},to:{x:600,y:100}},{id:'b',from:{x:100,y:120},to:{x:600,y:120}}]
  const routes=routeWires(cards,wires)
  const inside=(p:any,r:any)=>p.x>r.x&&p.x<r.x+r.width&&p.y>r.y&&p.y<r.y+r.height
  for(const id of ['a','b']){
    const pts=routes.get(id)!
    assert.deepEqual([pts[0],pts[pts.length-1]],[wires.find(w=>w.id===id)!.from,wires.find(w=>w.id===id)!.to])
    // Every stretch of it, sampled, keeps out of the middle card.
    for(let k=1;k<pts.length;k++)for(let t=0;t<=20;t++){const p={x:pts[k-1].x+(pts[k].x-pts[k-1].x)*t/20,y:pts[k-1].y+(pts[k].y-pts[k-1].y)*t/20};assert.ok(!inside(p,cards[1]),`${id} runs through the card at ${p.x},${p.y}`)}
    assert.ok(pts.every((p,k)=>k===0||p.x===pts[k-1].x||p.y===pts[k-1].y),'straight runs only')
  }
  const lanes=(id:string)=>routes.get(id)!.slice(1,-1).map(p=>p.y)
  assert.ok(lanes('a').some((y,k)=>y!==lanes('b')[k])||routes.get('a')!.length!==routes.get('b')!.length,'two lines are not drawn on top of each other')
  assert.ok(CLEARANCE>0)
  assert.match(roundedPath([{x:0,y:0},{x:50,y:0},{x:50,y:50}]),/^M 0 0 L 40 0 Q 50 0 50 10 L 50 50$/)
  assert.equal(routeWires([{x:0,y:0,width:10,height:10}],[]).size,0)
  // Cards too close for the usual room, and a card lying over another's row: still a way, not the old curve through them.
  const tight=[{x:0,y:0,width:100,height:100},{x:300,y:0,width:100,height:100},{x:300,y:110,width:100,height:100},{x:290,y:180,width:100,height:100}]
  const close=routeWires(tight,[{id:'gap',from:{x:100,y:50},to:{x:300,y:160}},{id:'under',from:{x:100,y:60},to:{x:290,y:200}}])
  assert.deepEqual([...close.keys()].sort(),['gap','under'])
})
test('moves read back from a saved view keep only places',async()=>{
  const {cleanMoves}=await import('../studio-ui/src/utils/moves.ts')
  assert.deepEqual(cleanMoves({'fe/a.ts':{x:10.4,y:-3},'repo:fe':{x:0,y:0},bad:{x:'1',y:2},worse:null,inf:{x:Infinity,y:1}}),{'fe/a.ts':{x:10,y:-3}})
  assert.deepEqual([cleanMoves(undefined),cleanMoves('x')],[{},{}])
})
test('by layer, a card of no known layer stands by the cards it is joined to, not in the middle',async()=>{
  const {columnsOf}=await import('../studio-ui/src/utils/columns.ts')
  const card=(file:string,layer:string|null,tables=false)=>({id:file,file,layer,group:null,focus:false,further:null,rows:[],more:[],...(tables&&{tables:true})}) as any
  const cards=[card('modal.tsx',null),card('dialog.tsx',null),card('upload.tsx','화면 조각'),card('alone.ts',null),card('save.ts',null),card('t',null,true),card('api.ts','API 호출')]
  const link=(fromFile:string,toFile:string)=>({fromFile,toFile})
  const column=columnsOf(cards,[link('modal.tsx','upload.tsx'),link('dialog.tsx','modal.tsx'),link('api.ts','save.ts'),link('save.ts','t')],true)
  assert.deepEqual(['modal.tsx','dialog.tsx','upload.tsx','alone.ts','save.ts','t'].map(f=>column.get(f)),[1,1,1,5,3,9],'a caller of a piece stands with it, so does its own caller; the rest as before')
  assert.equal(columnsOf(cards,[],false).get('modal.tsx'),0)
})

test('a flow step names its repository where the flow crosses into another one',async()=>{
  const {repoChange}=await import('../studio-ui/src/utils/repos.ts')
  const step=(file:string|null,at:string|null=null)=>({file,at:at?{file:at,line:1}:null}) as any
  assert.equal(repoChange(step('fe/a.ts'),null,true),'fe')
  assert.equal(repoChange(step('fe/b.ts'),step('fe/a.ts'),true),null)
  assert.equal(repoChange(step('cms/views.py'),step('fe/a.ts'),true),'cms')
  assert.equal(repoChange(step(null,'cms/urls.py'),step('fe/a.ts'),true),'cms')
  assert.equal(repoChange(step('cms/views.py'),step('fe/a.ts'),false),null,'one project names none')
})

test('a note or comment under a card row pushes the rows below it down by its own height',async()=>{
  const {NOTE_HEIGHT,rowMiddles,notesHeight}=await import('../studio-ui/src/utils/notes.ts')
  const none=()=>0
  assert.deepEqual(rowMiddles(['a','b','more'],0,none,46,26),[59,85,111],'nothing under the rows: as before')
  assert.equal(notesHeight(['a','b'],0,none),0)
  const strips=(id:string)=>id==='a'?2*NOTE_HEIGHT:0
  assert.deepEqual(rowMiddles(['a','b','more'],NOTE_HEIGHT,strips,46,26),[59+NOTE_HEIGHT,85+3*NOTE_HEIGHT,111+3*NOTE_HEIGHT])
  assert.equal(notesHeight(['a','b','more'],NOTE_HEIGHT,strips),3*NOTE_HEIGHT)
})

test('a comment or note shows all its text on a card unless folded to two lines, and the card grows to hold it',async()=>{
  const {wrapText,fitWidth}=await import('../studio-ui/src/utils/fitText.ts')
  assert.deepEqual(wrapText('short',200,11),['short'])
  assert.deepEqual(wrapText('one\ntwo',200,11),['one','two'],'its own line breaks stay')
  const words=wrapText('alpha beta gamma delta epsilon',80,11)
  assert.ok(words.length>1&&words.every(line=>fitWidth(line,11)<=80),'broken at spaces, each line in the room')
  assert.equal(words.join(' '),'alpha beta gamma delta epsilon','no word lost or split')
  const korean=wrapText('주문 상태를 확인하고 결제가 끝났는지 알려 주는 함수입니다.',100,11)
  assert.ok(korean.length>2&&korean.every(line=>fitWidth(line,11)<=100))
  assert.ok(wrapText('x'.repeat(100),60,11).every(line=>fitWidth(line,11)<=60),'a word longer than the room is broken')
  const {NOTE_HEIGHT,NOTE_LINE,stripHeight,foldable}=await import('../studio-ui/src/utils/notes.ts')
  const long=Array.from({length:6},(_,i)=>`line ${i}`).join('\n')
  assert.equal(stripHeight('short',296,false),NOTE_HEIGHT,'a short one is as before')
  assert.equal(foldable('short',296),false,'and has nothing to fold')
  assert.equal(stripHeight(long,296,false),6*NOTE_LINE+8,'every line shown')
  assert.equal(stripHeight(long,296,true),NOTE_HEIGHT,'folded: two lines')
  assert.equal(foldable(long,296),true)
  assert.ok(stripHeight('가'.repeat(60),296,false)>stripHeight('가'.repeat(60),600,false),'a wider card wraps less')
})

test('moving to linked code remembers where it came from, so it can go back step by step',async()=>{
  const {pushSpot,popSpot}=await import('../studio-ui/src/utils/backStack.ts')
  const spot=(id:string)=>({selected:id,focus:id,label:id+'()'})
  let stack=pushSpot([],spot('a'))
  stack=pushSpot(stack,spot('a'))
  assert.equal(stack.length,1,'the same place twice is one step')
  stack=pushSpot(stack,spot('b'))
  const {spot:last,rest}=popSpot(stack)
  assert.deepEqual([last?.selected,rest.length],['b',1])
  assert.deepEqual(popSpot([]),{spot:null,rest:[]})
  let long:any[]=[]
  for(let i=0;i<40;i++)long=pushSpot(long,spot('n'+i))
  assert.deepEqual([long.length,long[0].selected],[30,'n10'],'only the last 30 are kept')
})

test('a linked code\'s place opens at its line',async()=>{
  const {lineOf}=await import('../studio-ui/src/utils/backStack.ts')
  assert.equal(lineOf('L47'),47)
  assert.equal(lineOf('L12-L30'),12)
  assert.equal(lineOf(undefined),undefined)
  assert.equal(lineOf('top'),undefined)
})
test('a flow knows when it reaches a table, and hiding tables keeps every other step in its place',async()=>{
  const {TABLE_LAYER,reachesTable,shownSteps}=await import('../studio-ui/src/utils/flowSteps.ts')
  const step=(label:string,layer:string|null,children:any[]=[],helpers:any[]=[])=>({label,layer,children,helpers})
  const flow=step('get',null,[step('Order','모델',[step('shop_order',TABLE_LAYER)]),step('price',null)])
  assert.equal(reachesTable(flow),true);assert.equal(reachesTable(step('a',null,[],[step('t',TABLE_LAYER)])),true,'in shared code too')
  assert.equal(reachesTable(step('a',null,[step('b','모델')])),false)
  const order=flow.children[0]
  assert.deepEqual(shownSteps(order,false),[]);assert.deepEqual(shownSteps(order,true).map(([c,i]:any)=>[c.label,i]),[['shop_order',0]])
  assert.deepEqual(shownSteps(flow,false).map(([c,i]:any)=>[c.label,i]),[['Order',0],['price',1]],'places are kept, so open steps stay open')
})
test('domains: none picked draws them all, and unticking the last one goes back to all',async()=>{
  const {ALL_UNITS,shownUnitIds,unitToggle}=await import('../studio-ui/src/utils/units.ts')
  const choices=[{id:'a',entries:1,files:1},{id:'b',entries:5,files:1},{id:'c',entries:2,files:9}]
  assert.deepEqual(shownUnitIds([],choices),['b'],'never picked: the biggest one, so a large project opens quickly')
  assert.deepEqual(shownUnitIds([ALL_UNITS],choices),['a','b','c']);assert.deepEqual(shownUnitIds(['c','gone'],choices),['c'])
  const all=choices.map(c=>c.id)
  assert.deepEqual(unitToggle(['a'],all,'a'),[ALL_UNITS],'the last one unticked is all of them')
  assert.deepEqual(unitToggle([ALL_UNITS],all,'b'),['a','c'],'unticking one of all draws the rest')
  assert.deepEqual(unitToggle(['a','b'],all,'b'),['a']);assert.deepEqual(unitToggle(['a'],all,'c'),['a','c'])
  assert.deepEqual(unitToggle(['a','b'],all,'c'),[ALL_UNITS],'ticking the last missing one is all of them')
})
test('in the whole summary every address of the list counts as drawn, and unticking one draws the rest',async()=>{
  const {entryOn,entryToggle}=await import('../studio-ui/src/utils/entries.ts')
  const all=['a','b','c']
  assert.equal(entryOn([],'b'),true,'nothing picked: the summary stands for all')
  assert.equal(entryOn(['a'],'b'),false);assert.equal(entryOn(['a'],'a'),true)
  assert.deepEqual(entryToggle([],all,'b'),['a','c'])
  assert.deepEqual(entryToggle(['a','b'],all,'b'),['a']);assert.deepEqual(entryToggle(['a'],all,'c'),['a','c'])
  assert.deepEqual(entryToggle(['a'],all,'a'),[],'the last one unticked is the summary again')
  assert.deepEqual(entryToggle([],['a'],'a'),[],'a list of one stays the summary')
})

test('code opened under a row pushes the rows below it down, and widens its card',async()=>{
  const {CODE_CARD_WIDTH,CODE_HEAD,CODE_LINE,CODE_SHOWN,codeHeight,widthWith}=await import('../studio-ui/src/utils/codeView.ts')
  const {rowMiddles}=await import('../studio-ui/src/utils/notes.ts')
  const view={file:'a.py',start:3,lines:['def a():','    pass'],more:false}
  const tall=codeHeight(view)
  assert.equal(tall,CODE_HEAD+10+2*CODE_LINE)
  assert.equal(codeHeight({...view,lines:Array(CODE_SHOWN+40).fill('x')}),CODE_HEAD+10+CODE_SHOWN*CODE_LINE,'many lines scroll inside')
  assert.equal(codeHeight({error:'gone'}),CODE_HEAD+10+CODE_LINE)
  assert.equal(codeHeight(undefined),0)
  const middles=rowMiddles(['a','b'],0,()=>0,46,26,(id:string)=>(id==='a'?tall:0))
  assert.deepEqual(middles,[46+13,46+26+tall+13])
  const rows=[{id:'a'},{id:'b'}] as any
  assert.equal(widthWith(rows,{a:view},296),CODE_CARD_WIDTH);assert.equal(widthWith(rows,{},296),296)
})
