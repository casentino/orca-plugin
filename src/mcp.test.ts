import {assert,test} from 'orca/testing'
import {mkdir,mkdtemp,readFile,realpath,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createTools} from './mcp-tools.mjs'
import {createCliHost} from './cli-host.mjs'
import {answerApproval,beat,latestNavigation,pendingApprovals} from './navigation.mjs'

async function setup(options:any={}){
  const dir=await realpath(await mkdtemp(join(tmpdir(),'graph-studio-mcp-')))
  const state=join(dir,'state'),paths={app:join(dir,'app'),feat:join(dir,'app-feat'),notes:join(dir,'notes')}
  for(const p of Object.values(paths))await mkdir(p)
  const rows=[
    {id:'m',name:'app (main)',path:paths.app,branch:'refs/heads/main',hasGraph:true,projectId:'p',project:'app',isMain:true},
    {id:'f',name:'app (feat/x)',path:paths.feat,branch:'refs/heads/feat/x',hasGraph:true,projectId:'p',project:'app',isMain:false},
    {id:'n',name:'notes',path:paths.notes,branch:null,hasGraph:false,projectId:'q',project:'notes',isMain:true}]
  const calls:any[]=[],counts={sync:0,merge:0,tool:0}
  const studio={
    focusedId:async()=>'n',
    members:async(id:string)=>[{id,name:id,root:rows.find(r=>r.id===id)!.path}],
    syncer:{sync:async()=>{counts.sync++;if(options.syncMs)await later(options.syncMs);if(options.syncFails)throw Error('graphify broke');return {ok:true,output:'scanned'}}},
    handlers:{
      'workspaces.list':async()=>rows,
      'tools.run':async({tool}:any)=>{counts.tool++;if(options.syncMs)await later(options.syncMs);if(options.syncFails)throw Error('graphify broke');return {ok:true,output:'ran '+tool}},
      'workspaces.merge':async({workspaceIds}:any)=>{counts.merge++;return {id:'merged:'+workspaceIds.join(',')}},
      'graph.search':async(input:any)=>{calls.push(input);if(options.searchFailsOnce&&calls.length===1)throw Error('No graph yet');return {hits:[{id:'a_fn',label:'fn'},{id:'b_fn',label:'fn'},{id:'only',label:'only'}]}},
      'graph.nodeDetail':async({id}:any)=>id==='a_fn'||id==='only'?{id,label:'x'}:null,
      'views.list':async({project}:any)=>[{id:'saved-0001',name:'checkout flow '+(project??'everywhere'),memo:'m',lens:'flow',createdAt:1,updatedAt:2}],
      'views.open':async({id,keep}:any)=>(calls.push({open:{id,keep}}),{workspaceId:'f',entry:{id,name:'checkout flow',memo:'m',project:paths.feat,projectName:'checkout flow project',view:{lens:'dag',dagMode:'ego',dagFocusNodeId:'only',dagStartIds:['only'],dagTargetNodeId:null,pinned:[{id:'only',label:'x'}],cards:null}}}),
      'views.get':async({id}:any)=>({entry:{id,name:'checkout flow',project:paths.feat,projectName:'checkout flow project',view:{lens:'flow'}},markdown:'# checkout flow\n\n- start()'}),
      'views.update':async(input:any)=>{calls.push({update:input});return {ok:true}},
      'views.remove':async(input:any)=>{calls.push({remove:input});return {ok:true}},
      'views.save':async(input:any)=>{calls.push({save:input});return {id:'saved-0002'}},
      'features.unit':async({id}:any)=>['orders','billing'].includes(id)?{id,name:id,entries:[],own:[{path:'a.py'}],uses:{units:[],shared:[]},usedBy:{units:[],shared:[]}}:null,
      'notes.list':async({workspaceId}:any)=>({notes:{only:{text:'kept for '+workspaceId,updatedAt:1}},orphans:[{key:'k',label:'gone()',file:'a.py',text:'old'}]}),
      'notes.set':async(input:any)=>{calls.push({note:input});return {ok:true}},
      'notes.remove':async(input:any)=>{calls.push({removed:input});return {ok:true}},
      'tables.map':async(input:any)=>{calls.push({tables:input});return {pairs:input.model?{[input.model]:input.table}:{}}},
      'graph.summary':async(input:any)=>({workspaceId:input.workspaceId,loaded:true,stats:{nodes:1},communities:[],gods:[],cycles:[],surprises:[]}),
    }
  }
  const shown:Array<[string,string]>=[]
  const exportsFolder=join(dir,'exports')
  const svgOf=options.svgOf??(async(ask:any,workspaceId:string,name:string,view:any)=>{calls.push({drawn:{workspaceId,name,view,notes:await ask('notes.list',{workspaceId})}});return {svg:'<svg>'+name+'</svg>',cards:2,boxes:['BE · app','DB']}})
  const tools=createTools({studio,stateDirectory:state,openStudio:async(project:string,name:string)=>{shown.push([project,name])},version:'9.9.9',replyMs:150,pollMs:10,keepMs:0,svgOf,exportsFolder,cwd:()=>dir})
  const call=async(name:string,args:any={})=>tools.call(name,args)
  return {dir,state,paths,calls,counts,call,tools,opened:()=>shown.length,shown,exportsFolder}
}
const json=(r:any)=>JSON.parse(r.text)
const later=(ms:number)=>new Promise(done=>setTimeout(done,ms))

test('the studio\'s features are offered as tools',async()=>{
  const {dir,tools}=await setup()
  try{
    const names=tools.list().map((t:any)=>t.name)
    for(const name of ['studio_projects','graph_summary','graph_search','graph_node','graph_flow','graph_path','graph_community','graph_context','features_list','feature_unit','feature_calls','tools_list','tools_run','graph_sync','projects_merge','studio_show'])
      assert.equal(names.includes(name),true,name)
  }finally{await rm(dir,{recursive:true})}
})
test('a project is named by path, title or its repository, and defaults to the session\'s',async()=>{
  const {dir,paths,calls,call}=await setup()
  try{
    await call('graph_search',{project:paths.app,query:'q'})
    await call('graph_search',{project:'app (feat/x)',query:'q'})
    await call('graph_search',{project:'notes',query:'q'})
    await call('graph_search',{query:'q'})
    assert.deepEqual(calls.map(c=>c.workspaceId),['m','f','n','n'])
    const twice=await call('graph_search',{project:'app',query:'q'})
    assert.equal(twice.isError,true);assert.match(twice.text,/app \(main\)/);assert.match(twice.text,/app \(feat\/x\)/)
    const none=await call('graph_search',{project:'zzz',query:'q'})
    assert.equal(none.isError,true);assert.match(none.text,/notes/)
  }finally{await rm(dir,{recursive:true})}
})
test('worktrees are listed under their repository',async()=>{
  const {dir,call}=await setup()
  try{
    const {version,projects}=json(await call('studio_projects'))
    assert.equal(version,'9.9.9')
    assert.deepEqual(projects.map((p:any)=>[p.name,p.under??null]),[['app (main)',null],['app (feat/x)','app (main)'],['notes',null]])
  }finally{await rm(dir,{recursive:true})}
})
test('a symbol is found by id, or by a label only when it is unique',async()=>{
  const {dir,call}=await setup()
  try{
    assert.equal(json(await call('graph_node',{node:'a_fn'})).id,'a_fn')
    assert.equal(json(await call('graph_node',{node:'only'})).id,'only')
    const twice=await call('graph_node',{node:'fn'})
    assert.equal(twice.isError,true);assert.match(twice.text,/a_fn/);assert.match(twice.text,/b_fn/)
  }finally{await rm(dir,{recursive:true})}
})
test('tools that need a secret or send code to Claude are left to the panel',async()=>{
  const {dir,call}=await setup()
  try{
    const listed=json(await call('tools_list')).map((t:any)=>t.name)
    assert.equal(listed.includes('affected'),true)
    for(const tool of ['label','documents','neo4j-push']){
      assert.equal(listed.includes(tool),false,tool)
      assert.equal((await call('tools_run',{tool})).isError,true,tool)
    }
  }finally{await rm(dir,{recursive:true})}
})
test('reading a project again, merging and scan options run without asking, as the automatic sync does',async()=>{
  const {dir,state,counts,call}=await setup()
  try{
    assert.match((await call('graph_sync',{project:'notes'})).text,/scanned/)
    assert.match((await call('graph_sync',{project:'notes',mode:'extract'})).text,/scanned/);assert.equal(counts.sync,2)
    assert.match((await call('projects_merge',{projects:['app (main)','notes']})).text,/merged:m,n/);assert.equal(counts.merge,1)
    assert.match((await call('tools_run',{tool:'extract',project:'notes',values:{exclude:'vendor/'}})).text,/ran extract/)
    assert.deepEqual(await pendingApprovals(undefined,state),[])
  }finally{await rm(dir,{recursive:true})}
})
test('a change to the project waits for the person, and runs once when allowed',async()=>{
  const {dir,state,paths,counts,call,shown}=await setup()
  try{
    const first=await call('tools_run',{tool:'hook-install',project:'notes'})
    assert.match(first.text,/again/);assert.equal(counts.tool,0);assert.deepEqual(shown,[[paths.notes,'notes']])
    const [asked]=await pendingApprovals(undefined,state)
    assert.equal(asked.what,'graphify hook-install')
    assert.equal(await answerApproval(asked.token,true,state),true)
    const done=await call('tools_run',{tool:'hook-install',project:'notes'})
    assert.equal(done.isError,undefined);assert.match(done.text,/ran hook-install/);assert.equal(counts.tool,1)
  }finally{await rm(dir,{recursive:true})}
})
test('a change the person refuses does not run',async()=>{
  const {dir,state,counts,call}=await setup()
  try{
    await call('tools_run',{tool:'hook-install',project:'notes'})
    const [asked]=await pendingApprovals(undefined,state)
    await answerApproval(asked.token,false,state)
    const refused=await call('tools_run',{tool:'hook-install',project:'notes'})
    assert.equal(refused.isError,true);assert.equal(counts.tool,0)
  }finally{await rm(dir,{recursive:true})}
})
test('showing something brings that project forward in the Graph Studio window, every time',async()=>{
  const {dir,state,paths,call,shown}=await setup()
  try{
    await call('studio_show',{project:'app (feat/x)',node:'only'})
    const asked=await latestNavigation(state)
    assert.equal(asked.project,paths.feat);assert.equal(asked.nodeId,'only');assert.equal(asked.lens,'flow')
    assert.deepEqual(shown,[[paths.feat,'app (feat/x)']])
    await beat(state)
    await call('studio_show',{project:'notes',lens:'radar'})
    assert.deepEqual(shown[1],[paths.notes,'notes']);assert.equal((await latestNavigation(state)).lens,'radar')
  }finally{await rm(dir,{recursive:true})}
})
test('outside Orca\'s panel, projects come from the orca command',async()=>{
  const dir=await realpath(await mkdtemp(join(tmpdir(),'graph-studio-cli-')))
  try{
    const app=join(dir,'app'),sub=join(app,'src'),folder=join(dir,'notes')
    for(const p of [app,sub,folder])await mkdir(p,{recursive:true})
    const answers:any={
      'worktree list':{worktrees:[{id:'r::'+app,repoId:'r',hostId:'local',path:app,branch:'refs/heads/main',displayName:'main',isArchived:false},{id:'x',repoId:'r',hostId:'ssh:far',path:'/far',branch:null,displayName:'far',isArchived:false}]},
      'repo list':{repos:[{id:'r',path:app,displayName:'app',kind:'git'},{id:'f',path:folder,displayName:'notes',kind:'folder'}]}}
    const host=createCliHost({cwd:sub,run:async(args:string[])=>answers[args.slice(0,2).join(' ')]})
    const rows=await host.listWorkspaces()
    assert.deepEqual(rows.map((r:any)=>[r.id,r.kind,r.project,r.projectId,r.hostId]),[['r::'+app,'worktree','app','r','local'],['f','folder','notes','f','local']])
    assert.equal(await host.focusedId(),'r::'+app)
    const offline=createCliHost({cwd:folder,run:async()=>{throw Error('no orca')}})
    assert.deepEqual((await offline.listWorkspaces()).map((r:any)=>r.path),[folder])
  }finally{await rm(dir,{recursive:true})}
})
test('an allowed change that outlasts one answer is not run again later',async()=>{
  const {dir,state,counts,call}=await setup({syncMs:300})
  try{
    const hook={tool:'hook-install',project:'notes'}
    await call('tools_run',hook)
    const [asked]=await pendingApprovals(undefined,state)
    await answerApproval(asked.token,true,state)
    assert.match((await call('tools_run',hook)).text,/again/)
    await later(400)
    assert.match((await call('tools_run',hook)).text,/ran/)
    assert.equal(counts.tool,1)
    // The next one asks the person again.
    assert.match((await call('tools_run',hook)).text,/allow/)
    assert.equal(counts.tool,1)
  }finally{await rm(dir,{recursive:true})}
})
test('an allowed change that fails is reported, and asks again next time',async()=>{
  const {dir,state,counts,call}=await setup({syncFails:true})
  try{
    const hook={tool:'hook-install',project:'notes'}
    await call('tools_run',hook)
    await answerApproval((await pendingApprovals(undefined,state))[0].token,true,state)
    const failed=await call('tools_run',hook)
    assert.equal(failed.isError,true);assert.match(failed.text,/graphify broke/)
    assert.match((await call('tools_run',hook)).text,/allow/)
    assert.equal(counts.tool,1)
  }finally{await rm(dir,{recursive:true})}
})
test('a failed read is tried again on the next call',async()=>{
  const {dir,call}=await setup({searchFailsOnce:true})
  try{
    assert.equal((await call('graph_search',{query:'q'})).isError,true)
    assert.equal((await call('graph_search',{query:'q'})).isError,undefined)
  }finally{await rm(dir,{recursive:true})}
})
test('saved views can be listed, read as text, opened in the panel and saved from a flow',async()=>{
  const {dir,state,paths,calls,call,tools,shown}=await setup()
  try{
    for(const name of ['views_list','views_read','views_open','views_save'])assert.equal(tools.list().some((t:any)=>t.name===name),true,name)
    assert.equal(json(await call('views_list',{}))[0].name,'checkout flow everywhere')
    assert.equal(json(await call('views_list',{project:'app (feat/x)'}))[0].name,'checkout flow '+paths.feat)
    const read=await call('views_read',{id:'saved-0001'})
    assert.equal(read.text,'# checkout flow\n\n- start()')
    await call('views_open',{id:'saved-0001'})
    const asked=await latestNavigation(state)
    assert.equal(asked.project,paths.feat);assert.equal(asked.savedId,'saved-0001');assert.deepEqual(shown.at(-1),[paths.feat,'checkout flow project'])
    assert.equal(json(await call('views_save',{node:'only',up:true,name:'how only works',memo:'found it'})).id,'saved-0002')
    const {save}=calls.find((c:any)=>c.save)
    assert.equal(save.workspaceId,'n');assert.equal(save.name,'how only works');assert.equal(save.memo,'found it')
    assert.equal(save.view.lens,'flow');assert.equal(save.view.dagFocusNodeId,'only');assert.deepEqual(save.view.flow,{up:true,toggled:{},openAll:true})
  }finally{await rm(dir,{recursive:true})}
})
test('a saved view is replaced by its id, renamed, and deleted once the person allows it',async()=>{
  const {dir,state,calls,call,tools}=await setup()
  try{
    for(const name of ['views_update','views_delete'])assert.equal(tools.list().some((t:any)=>t.name===name),true,name)
    await call('views_save',{id:'saved-0001',node:'only',name:'again'})
    assert.equal(calls.find((c:any)=>c.save).save.id,'saved-0001')
    assert.deepEqual(json(await call('views_update',{id:'saved-0001',memo:'new memo'})),{ok:true,id:'saved-0001'})
    assert.deepEqual(calls.find((c:any)=>c.update).update,{id:'saved-0001',memo:'new memo'})
    calls.length=0
    await call('views_update',{id:'saved-0001',text:'# hand written'})
    assert.deepEqual(calls.find((c:any)=>c.update).update,{id:'saved-0001',text:'# hand written'},'the text alone')
    calls.length=0
    const changed=json(await call('views_update',{id:'saved-0001',add_starts:['a_fn'],remove_pins:['only'],mode:'blast',columns:true,name:'renamed'}))
    assert.equal(changed.ok,true)
    const {save}=calls.find((c:any)=>c.save)
    assert.equal(save.id,'saved-0001');assert.equal(save.name,'renamed');assert.equal(save.memo,'m');assert.equal(save.workspaceId,'f')
    assert.deepEqual(save.view.dagStartIds,['only','a_fn']);assert.equal(save.view.dagMode,'blast');assert.deepEqual(save.view.pinned,[]);assert.equal(save.view.cards.columns,true)
    assert.equal(calls.some((c:any)=>c.update),false,'name goes with the drawing')
    calls.length=0
    assert.match((await call('views_update',{id:'saved-0001',remove_starts:['only']})).text,/at least one start/)
    assert.equal(calls.some((c:any)=>c.save),false)
    await call('views_update',{id:'saved-0001',remove_starts:['only'],add_starts:['a_fn']})
    const again=calls.find((c:any)=>c.save).save.view
    assert.deepEqual(again.dagStartIds,['a_fn']);assert.equal(again.dagFocusNodeId,'a_fn','the drawing starts at what is left')
    assert.match((await call('views_update',{id:'saved-0001',mode:'path'})).text,/path needs/)
    calls.length=0
    assert.match((await call('views_delete',{id:'saved-0001'})).text,/allow/)
    const [asked]=await pendingApprovals(undefined,state)
    assert.match(asked.what,/checkout flow/)
    assert.equal(calls.some((c:any)=>c.remove),false,'nothing is deleted before the person answers')
    await answerApproval(asked.token,true,state)
    assert.deepEqual(json(await call('views_delete',{id:'saved-0001'})),{ok:true})
    assert.deepEqual(calls.find((c:any)=>c.remove).remove,{id:'saved-0001'})
  }finally{await rm(dir,{recursive:true})}
})
test('views_save keeps any lens: a domain, drawn domains, a call drawing, pins and filters',async()=>{
  const {dir,calls,call}=await setup()
  const saved=async(args:any)=>{calls.length=0;const r=await call('views_save',{name:'n',...args});assert.equal(r.isError,undefined,r.text);return calls.find((c:any)=>c.save).save.view}
  try{
    let v=await saved({features:['orders']})
    assert.equal(v.lens,'features');assert.equal(v.featureId,'orders');assert.deepEqual(v.drawnUnitIds,['orders'])
    v=await saved({lens:'dag',features:['orders','billing']})
    assert.equal(v.lens,'dag');assert.equal(v.dagMode,'community');assert.deepEqual(v.drawnUnitIds,['orders','billing'])
    v=await saved({node:'only',mode:'blast'})
    assert.equal(v.lens,'dag');assert.equal(v.dagMode,'blast');assert.equal(v.dagFocusNodeId,'only');assert.equal(v.flow,null)
    v=await saved({node:'only',to:'a_fn'})
    assert.equal(v.lens,'dag');assert.equal(v.dagMode,'path');assert.equal(v.dagTargetNodeId,'a_fn')
    v=await saved({lens:'dag',community:'3'})
    assert.equal(v.dagMode,'community');assert.equal(v.dagCommunityId,'3')
    v=await saved({lens:'radar',pins:['only'],language:'python',folder:'src'})
    assert.equal(v.lens,'radar');assert.deepEqual(v.pinned,[{id:'only',label:'x'}]);assert.equal(v.language,'python');assert.equal(v.folder,'src')
    v=await saved({node:'only'})
    assert.equal(v.lens,'flow');assert.deepEqual(v.flow,{up:false,toggled:{},openAll:true})
    v=await saved({nodes:['only','a_fn']})
    assert.equal(v.lens,'dag');assert.equal(v.dagMode,'ego');assert.deepEqual(v.dagStartIds,['only','a_fn']);assert.equal(v.dagFocusNodeId,'only','several starts drawn together')
    v=await saved({nodes:['only','a_fn'],columns:true})
    assert.equal(v.cards.columns,true,'cards in columns by layer');assert.equal((await saved({node:'only',mode:'blast'})).cards,null)
    v=await saved({nodes:['a_fn'],mode:'blast'})
    assert.equal(v.dagMode,'blast');assert.deepEqual(v.dagStartIds,['a_fn'])
    for(const bad of [{},{features:['nope']},{lens:'flow'},{lens:'dag',mode:'path',node:'only'},{lens:'features'},{lens:'nowhere',node:'only'},{nodes:['only'],mode:'path'},{nodes:['fn']}]){
      const r=await call('views_save',{name:'n',...bad});assert.equal(r.isError,true,JSON.stringify(bad))
    }
  }finally{await rm(dir,{recursive:true})}
})

test('boundaries are saved with a call drawing and changed in place',async()=>{
  const {dir,calls,call}=await setup()
  const saved=async(args:any)=>{calls.length=0;const r=await call('views_save',{name:'n',...args});assert.equal(r.isError,undefined,r.text);return calls.find((c:any)=>c.save).save.view}
  try{
    let v=await saved({nodes:['only','a_fn'],boundaries:true})
    assert.equal(v.cards.boundaries,true);assert.equal(v.cards.columns,false)
    v=await saved({node:'only',mode:'ego',columns:true,boundaries:true})
    assert.deepEqual([v.cards.columns,v.cards.boundaries],[true,true])
    assert.equal((await saved({node:'only',mode:'ego'})).cards,null)
    calls.length=0
    assert.equal(json(await call('views_update',{id:'saved-0001',boundaries:true})).ok,true)
    const {save}=calls.find((c:any)=>c.save)
    assert.equal(save.view.cards.boundaries,true);assert.equal(save.view.cards.columns,undefined,'only what was asked changes')
  }finally{await rm(dir,{recursive:true})}
})
test('views_export writes a saved call drawing as SVG and answers where, with no window and without reordering merged sets',async()=>{
  const {dir,calls,call,exportsFolder,opened}=await setup()
  try{
    const first=json(await call('views_export',{id:'saved-0001'}))
    assert.equal(first.path,join(exportsFolder,'checkout flow-saved-0001.svg'));assert.deepEqual(first.boxes,['BE · app','DB']);assert.equal(first.cards,2)
    assert.equal(await readFile(first.path,'utf8'),'<svg>checkout flow project</svg>')
    assert.deepEqual(calls.find((c:any)=>c.open).open,{id:'saved-0001',keep:false})
    const {drawn}=calls.find((c:any)=>c.drawn)
    assert.equal(drawn.workspaceId,'f');assert.equal(drawn.view.lens,'dag');assert.equal(drawn.notes.notes.only.text,'kept for f','the studio\'s requests are run for it')
    assert.equal(opened(),0,'the window is not needed')
    await mkdir(join(dir,'docs'))
    assert.equal(json(await call('views_export',{id:'saved-0001',path:'docs/flow.svg'})).path,join(dir,'docs','flow.svg'),'a relative path is from the session\'s folder')
    assert.equal(await readFile(join(dir,'docs','flow.svg'),'utf8'),'<svg>checkout flow project</svg>')
    assert.match((await call('views_export',{id:'saved-0001',path:'docs/flow.png'})).text,/\.svg/)
    assert.match((await call('views_export',{id:'saved-0001',path:'nowhere/flow.svg'})).text,/No folder/)
  }finally{await rm(dir,{recursive:true})}
})
test('views_export draws only call drawings and says why it cannot',async()=>{
  const {dir,call}=await setup({svgOf:async()=>{throw Error('이 화면은 지금 그릴 카드가 없습니다.')}})
  try{
    const r=await call('views_export',{id:'saved-0001'})
    assert.equal(r.isError,true);assert.match(r.text,/그릴 카드가 없습니다/)
  }finally{await rm(dir,{recursive:true})}
})
test('outside models are listed and set by project, and the answer says a sync draws them',async()=>{
  const {dir,calls,call}=await setup()
  try{
    assert.deepEqual(json(await call('tables_map',{project:'app (main)'})),{pairs:{}})
    const set=json(await call('tables_map',{project:'app (main)',model:'AuditLog',table:'audit_log'}))
    assert.deepEqual(set.pairs,{AuditLog:'audit_log'});assert.match(set.next,/graph_sync/)
    assert.deepEqual(calls.filter((c:any)=>c.tables).map((c:any)=>Object.keys(c.tables).sort()),[['workspaceId'],['model','table','workspaceId']])
  }finally{await rm(dir,{recursive:true})}
})
test('notes on code are read and written by symbol, and a lost one can be removed',async()=>{
  const {dir,calls,call}=await setup()
  try{
    const listed=json(await call('notes_list',{project:'app (main)'}))
    assert.deepEqual(listed.notes,[{id:'only',label:'x',text:'kept for m'}])
    assert.deepEqual(listed.orphans,[{key:'k',label:'gone()',file:'a.py',text:'old'}])
    calls.length=0
    assert.equal((await call('notes_set',{project:'app (main)',node:'only',text:'entry'})).isError,undefined)
    assert.deepEqual(calls.find((c:any)=>c.note).note,{workspaceId:'m',id:'only',text:'entry'})
    assert.equal((await call('notes_set',{node:'fn',text:'x'})).isError,true,'a name of several symbols is refused')
    await call('notes_remove',{key:'k'})
    assert.deepEqual(calls.find((c:any)=>c.removed).removed,{key:'k'})
  }finally{await rm(dir,{recursive:true})}
})
test('feature_unit can give only some of its parts, so a big page fits',async()=>{
  const {dir,call}=await setup()
  try{
    assert.deepEqual(json(await call('feature_unit',{id:'orders',parts:['uses','usedBy']})),{id:'orders',name:'orders',uses:{units:[],shared:[]},usedBy:{units:[],shared:[]}})
    assert.deepEqual(Object.keys(json(await call('feature_unit',{id:'orders'}))).sort(),['entries','id','name','own','usedBy','uses'])
  }finally{await rm(dir,{recursive:true})}
})
