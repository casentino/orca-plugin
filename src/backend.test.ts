import {assert,test} from 'orca/testing'
import {execFileSync} from 'node:child_process'
import {mkdir,mkdtemp,readFile,realpath,rm,symlink,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {basename,dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'

// The worker keeps its files under the home folder, so give it one of its own before loading it.
const home=await realpath(await mkdtemp(join(tmpdir(),'graph-home-')))
process.env.HOME=home
process.on('exit',()=>{try{execFileSync('/bin/rm',['-rf',home])}catch{}})
const {mergeGraphs,withBackend}:any=await import('./combine.mjs')
const {createSyncer,fingerprint}:any=await import('./autosync.mjs')
const {graphLocation}:any=await import('./location.mjs')
const {default:activate}:any=await import('./worker.mjs')

const script=join(dirname(fileURLToPath(import.meta.url)),'backend.py')
const put=async(root:string,files:Record<string,string>)=>{for(const [name,text] of Object.entries(files)){await mkdir(dirname(join(root,name)),{recursive:true});await writeFile(join(root,name),text)}}

// Stands in for graphify: one node per file, class and function, on its `def` line.
function graphOf(files:Record<string,string>){
  const nodes:any[]=[]
  for(const [file,text] of Object.entries(files)){
    nodes.push({id:file,label:basename(file),source_file:file,source_location:'L1',community:0,file_type:'code'})
    text.split('\n').forEach((line,i)=>{const m=/^\s*(?:async def|def|class) (\w+)/.exec(line);if(m)nodes.push({id:`${file}:${m[1]}`,label:m[1],source_file:file,source_location:`L${i+1}`,community:0,file_type:'code'})})
  }
  return {nodes,links:[]}
}
async function analyse(files:Record<string,string>){
  const root=await mkdtemp(join(home,'p-'))
  await put(root,{...files,'graph.json':JSON.stringify(graphOf(files))})
  execFileSync('python3',['-I',script,root,join(root,'graph.json'),join(root,'out.json')])
  const out=JSON.parse(await readFile(join(root,'out.json'),'utf8'))
  return {...out,has:(s:string,r:string,t:string)=>out.links.some((l:any)=>l.source===s&&l.relation===r&&l.target===t),labels:out.nodes.map((n:any)=>n.label).sort()}
}

test('FastAPI addresses include every prefix, and dependencies are linked',async()=>{
  const r=await analyse({
    'app/main.py':'from fastapi import FastAPI\nfrom app.orders import router as orders\napp = FastAPI()\napp.include_router(orders, prefix="/api")\n',
    'app/deps.py':'from typing import Annotated\nfrom fastapi import Depends\ndef get_db():\n    pass\nDb = Annotated[object, Depends(get_db)]\n',
    'app/orders.py':'from fastapi import APIRouter\nfrom app.deps import Db\nrouter = APIRouter(prefix="/orders")\n@router.post("/{order_id}/pay")\nasync def pay(order_id: int, db: Db):\n    pass\n'})
  assert.deepEqual(r.labels,['POST /api/orders/{order_id}/pay'])
  assert.ok(r.has('endpoint:POST /api/orders/{order_id}/pay','routes_to','app/orders.py:pay'))
  assert.ok(r.has('app/orders.py:pay','depends_on','app/deps.py:get_db'))
  assert.equal(r.links.find((l:any)=>l.source==='app/orders.py:pay'&&l.relation==='depends_on').source_file,'app/orders.py','where it is used, not where the alias is written')
})
test('Django addresses follow include, routers and view classes',async()=>{
  const r=await analyse({
    'site/urls.py':'from django.urls import include, path\nurlpatterns = [path("api/", include("shop.urls"))]\n',
    'shop/urls.py':'from django.urls import include, path\nfrom rest_framework.routers import DefaultRouter\nfrom .views import Cart, ItemSet\nrouter = DefaultRouter()\nrouter.register("items", ItemSet)\nurlpatterns = [path("cart/<int:pk>/", Cart.as_view()), path("", include(router.urls))]\n',
    'shop/views.py':'class Cart(APIView):\n    def get(self, request, pk):\n        pass\nclass ItemSet(ReadOnlyModelViewSet):\n    @action(detail=True, methods=["post"])\n    def restock(self, request, pk):\n        pass\n'})
  assert.deepEqual(r.labels,['GET /api/cart/{pk}/','GET /api/items/','GET /api/items/{pk}/','POST /api/items/{pk}/restock/'])
  assert.ok(r.has('endpoint:GET /api/cart/{pk}/','routes_to','shop/views.py:get'))
})
test('router actions are read from mixins and from DRF before 3.9, and a router can be given its viewset by name',async()=>{
  const r=await analyse({
    'pro/urls.py':'from django.urls import include, path\nfrom pro.routers import router\nurlpatterns = [path("", include(router.urls))]\n',
    'pro/routers.py':'from rest_framework import routers\nfrom calc.views import CalculateViewSet, OldViewSet\nrouter = routers.DefaultRouter()\nrouter.register(r"calculates", CalculateViewSet, basename="calculates")\nrouter.register(prefix=r"olds", viewset=OldViewSet)\n',
    'calc/mixins.py':'from rest_framework.decorators import action\nclass PaymentsMixin:\n    @action(detail=False, methods=["get"], url_path="payments/export")\n    def payments_export(self, request):\n        pass\n',
    'calc/views.py':'from rest_framework import viewsets\nfrom rest_framework.decorators import action, list_route, detail_route\nfrom calc.mixins import PaymentsMixin\nclass CalculateViewSet(PaymentsMixin, viewsets.GenericViewSet):\n    @action(detail=False, methods=["get"], url_path="export")\n    def export(self, request):\n        pass\nclass OldViewSet(viewsets.GenericViewSet):\n    @list_route(methods=["get"], url_path="export")\n    def export(self, request):\n        pass\n    @detail_route(methods=["put"])\n    def hold(self, request, pk=None):\n        pass\n'})
  assert.deepEqual(r.labels,['GET /calculates/export/','GET /calculates/payments/export/','GET /olds/export/','PUT /olds/{pk}/hold/'])
  assert.ok(r.has('endpoint:GET /calculates/payments/export/','routes_to','calc/mixins.py:payments_export'))
})
test('tasks, signals and model relations are linked',async()=>{
  const r=await analyse({
    'shop/models.py':'from django.db import models\nclass User(models.Model):\n    pass\nclass Order(models.Model):\n    user = models.ForeignKey("shop.User", on_delete=models.CASCADE)\n',
    'shop/tasks.py':'from celery import shared_task\nfrom .models import Order\n@shared_task\ndef receipt(pk):\n    Order.objects.get(pk=pk)\n',
    'shop/signals.py':'from django.db.models.signals import post_save\nfrom django.dispatch import receiver\nfrom .models import Order\nfrom .tasks import receipt\n@receiver(post_save, sender=Order)\ndef saved(instance, **kwargs):\n    receipt.delay(instance.pk)\n'})
  assert.ok(r.has('shop/models.py:Order','related_to','shop/models.py:User'))
  assert.ok(r.has('shop/tasks.py:receipt','queries','shop/models.py:Order'))
  assert.ok(r.has('shop/models.py:Order','triggers','shop/signals.py:saved'))
  assert.ok(r.has('shop/signals.py:saved','enqueues','shop/tasks.py:receipt'))
})
test('a model is stored in its table, named by Meta, its app or __tablename__, and raw SQL reaches tables too',async()=>{
  const r=await analyse({
    'shop/models.py':'from django.db import models\nclass Base(models.Model):\n    class Meta:\n        abstract = True\nclass Order(Base):\n    pass\nclass Item(models.Model):\n    class Meta:\n        db_table = "shop_item_v2"\nclass Note:\n    pass\n',
    'shop/models/refund.py':'from django.db import models\nclass Refund(models.Model):\n    class Meta:\n        app_label = "pay"\n',
    'ledger/tables.py':'class Entry(Base):\n    __tablename__ = "ledger_entry"\n',
    'shop/reports.py':'from django.db import connection\ndef totals():\n    with connection.cursor() as c:\n        c.execute("SELECT * FROM shop_order o JOIN `shop_item_v2` i ON i.order_id = o.id")\ndef close():\n    Order.objects.raw("UPDATE shop_order SET closed = 1")\n'})
  assert.ok(r.has('shop/models.py:Order','stored_in','table:shop_order'),'the app folder and the class name')
  assert.ok(r.has('shop/models.py:Item','stored_in','table:shop_item_v2'),'Meta.db_table')
  assert.ok(r.has('shop/models/refund.py:Refund','stored_in','table:pay_refund'),'Meta.app_label')
  assert.ok(r.has('ledger/tables.py:Entry','stored_in','table:ledger_entry'),'__tablename__')
  assert.ok(r.has('shop/reports.py:totals','queries','table:shop_order')&&r.has('shop/reports.py:totals','queries','table:shop_item_v2'),'FROM and JOIN')
  assert.ok(r.has('shop/reports.py:close','queries','table:shop_order'),'UPDATE')
  const tables=r.nodes.filter((x:any)=>x._origin==='table')
  assert.deepEqual(tables.map((x:any)=>x.label).sort(),['ledger_entry','pay_refund','shop_item_v2','shop_order'],'an abstract model and a plain class have no table')
  assert.deepEqual(tables.map((x:any)=>x.file_type),['table','table','table','table'])
  assert.equal(tables.find((x:any)=>x.label==='shop_order').source_file,'shop/models.py','a table sits with the model that declares it')
})
test('a route table is read, and only when it names real functions',async()=>{
  const r=await analyse({'app.py':'def _status(req):\n    pass\ndef _item(req):\n    pass\nROUTES = {("GET", "/v1/status"): _status, ("GET", "/v1/item/"): _item, "POST /v1/status": _status}\nREPLIES = {("GET", "/v1/fake"): 200}\n'})
  assert.deepEqual(r.labels,['GET /v1/item/','GET /v1/status','POST /v1/status'])
  const g=withBackend({nodes:[...graphOf({'app.py':'def _status(req):\n    pass\ndef _item(req):\n    pass\n'}).nodes,n('t','tests/test_a.py')],links:[]},{...r,calls:['/v1/item/7','/v1/status','/v1/status/7'].map(path=>({source:'t',kind:'http',method:'GET',path}))})
  assert.deepEqual(g.links.filter((l:any)=>l.relation==='calls_api').map((l:any)=>l.target),['endpoint:GET /v1/item/','endpoint:GET /v1/status'],'only the trailing slash takes more')
})
test('a Django test that names its address is linked to it',async()=>{
  const r=await analyse({
    'site/urls.py':'from django.urls import include, path\nurlpatterns = [path("api/", include(("shop.urls", "shop")))]\n',
    'shop/urls.py':'from django.urls import path\nfrom .views import cart, home\nurlpatterns = [path("cart/<int:pk>/", cart, name="cart"), path("", home, name="home")]\n',
    'shop/views.py':'def cart(request, pk):\n    pass\ndef home(request):\n    pass\n',
    'shop/tests/test_cart.py':'class CartTest:\n    def setUp(self):\n        self.url = reverse("shop:cart", args=[1])\n    def test_cart(self):\n        self.client.get(self.url)\n    def test_unknown(self):\n        self.client.get(reverse("other:cart"))\n'})
  assert.deepEqual(r.calls.map((c:any)=>[c.source,c.path]),[['shop/tests/test_cart.py:test_cart','/api/cart/{pk}/']])
})
test('projects that store a model in the same table meet at it when merged, but each keeps its own framework tables',()=>{
  const part=(name:string)=>({name,root:'/'+name,raw:{nodes:[n('m','m.py')],links:[]},backend:{nodes:['shop_order','auth_user'].map(t=>({id:'table:'+t,label:t,file_type:'table',source_file:'m.py',community:0,_origin:'table'})),
    links:['shop_order','auth_user'].map(t=>({source:'m',target:'table:'+t,relation:'stored_in'})),calls:[],tasks:{}}})
  const one=mergeGraphs([part('a'),part('b')])
  assert.deepEqual(one.raw.nodes.map((x:any)=>x.id),['a::m','table:shop_order','a::table:auth_user','b::m','b::table:auth_user'])
  assert.deepEqual(one.raw.links.filter((l:any)=>l.target==='table:shop_order').map((l:any)=>l.source),['a::m','b::m'])
  assert.deepEqual(withBackend(part('a').raw,part('a').backend).nodes.map((x:any)=>x.id),['m','table:shop_order','table:auth_user'],'a table is kept for the code that uses it')
})
test('of two copies of a service, a call means the one beside it',()=>{
  const e=(dir:string)=>({id:dir,label:'GET /x/y',source_file:dir+'/api.py',_origin:'backend'}),backend={nodes:[e('one'),e('two')],links:['one','two'].map(source=>({source,target:'h',relation:'routes_to'})),calls:['two/tests/test_a.py','three/b.py'].map(file=>({source:file,kind:'http',method:'GET',path:'/x/y',source_file:file}))}
  const g=withBackend({nodes:[n('h','h.py'),n('two/tests/test_a.py',''),n('three/b.py','')],links:[]},backend)
  assert.deepEqual(g.links.filter((l:any)=>l.relation==='calls_api').map((l:any)=>[l.source,l.target]),[['two/tests/test_a.py','two']])
})
test('a file that cannot be parsed does not stop the rest',async()=>{
  const r=await analyse({'bad.py':'def broken(:\n','ok.py':'from fastapi import FastAPI\napp = FastAPI()\n@app.get("/ok")\ndef ok():\n    pass\n'})
  assert.deepEqual(r.labels,['GET /ok'])
})

const n=(id:string,file:string)=>({id,label:id,source_file:file,community:0})
const endpoint=(path:string,target:string)=>({nodes:[{id:'endpoint:GET '+path,label:'GET '+path,source_file:'u.py',community:0,_origin:'backend'}],links:[{source:'endpoint:GET '+path,target,relation:'routes_to'}]})
test('links from an older analysis to removed code are dropped',()=>{
  const g=withBackend({nodes:[n('a','a.py')],links:[]},{...endpoint('/x','gone'),calls:[],tasks:{}})
  assert.deepEqual(g.nodes.map((x:any)=>x.id),['a']);assert.deepEqual(g.links,[])
})
test('merged projects keep equal ids apart and link a call to the one service that answers it',()=>{
  const call={source:'f',kind:'http',method:'GET',path:'/orders/{id}',partial:true,source_file:'a.py',source_location:'L3'}
  const web={name:'web',root:'/w',raw:{nodes:[n('f','a.py')],links:[]},backend:{nodes:[],links:[],calls:[call]}}
  const api={name:'api',root:'/a',raw:{nodes:[n('f','a.py')],links:[]},backend:endpoint('/api/orders/{pk}','f')}
  const one=mergeGraphs([web,api]),calls=(g:any)=>g.raw.links.filter((l:any)=>l.relation==='calls_api')
  assert.deepEqual(one.raw.nodes.map((x:any)=>x.source_file),['web/a.py','api/a.py','api/u.py'])
  assert.deepEqual(calls(one).map((l:any)=>[l.source,l.target,l.confidence]),[['web::f','api::endpoint:GET /api/orders/{pk}','INFERRED']])
  const two=mergeGraphs([web,api,{...api,root:'/b'}])
  assert.deepEqual([...two.roots],[['web','/w'],['api','/a'],['api-2','/b']])
  assert.deepEqual(calls(two),[],'two services answer, so neither is claimed')
})

async function repo(){
  const root=await realpath(await mkdtemp(join(home,'r-'))),git=(...args:string[])=>execFileSync('git',['-C',root,'-c','user.name=t','-c','user.email=t@t','-c','commit.gpgsign=false',...args],{stdio:'pipe'})
  await put(root,{'a.py':'x = 1\n','notes.txt':'a\n'});git('init','-q');git('add','.');git('commit','-qm','a')
  return {root,git}
}
test('the fingerprint follows code, staged or not, and ignores other files',async()=>{
  const {root,git}=await repo(),first=await fingerprint(root)
  await put(root,{'notes.txt':'b\n'});assert.equal(await fingerprint(root),first)
  await put(root,{'a.py':'x = 22\n'});const edited=await fingerprint(root);assert.notEqual(edited,first)
  git('add','.');assert.equal(await fingerprint(root),edited)
  await put(root,{'b.py':''});assert.notEqual(await fingerprint(root),edited)
  assert.equal(await fingerprint(home),null)
})
test('automatic sync waits for edits to settle, runs once, and does not repeat a failure',async()=>{
  const root=join(home,'watched'),{file,directory}=graphLocation(root);let seen='1',time=0,ok=true,scans=0
  const s=createSyncer({scan:async()=>{scans++;return {ok,error:'no'}},look:async()=>seen,now:()=>time}),check=async()=>{time+=10_000;await s.check(root)}
  await check();await check();assert.equal(scans,0,'never scanned by the person')
  await mkdir(dirname(file),{recursive:true});await writeFile(file,'{}')
  await check();assert.equal(scans,0);await check();assert.equal(scans,1)
  await check();await check();assert.equal(scans,1)
  seen='2';await check();seen='3';await check();assert.equal(scans,1,'still changing')
  ok=false;await check();assert.equal(scans,2)
  await check();await check();assert.equal(scans,2,'same failure')
  await rm(directory,{recursive:true})
})
test('the worker merges projects, and opens a merged file in its own project',async()=>{
  const roots:string[]=[]
  for(const name of ['web','api']){
    const root=join(home,name),{file}=graphLocation(root);roots.push(root)
    await put(root,{'a.py':''});await mkdir(dirname(file),{recursive:true});await writeFile(file,JSON.stringify({nodes:[n('f','a.py')],links:[]}))
  }
  const handlers:any={},opened:any[]=[]
  activate({log(){},commands:{register(){}},panels:{handle:(k:string,f:any)=>{handlers[k]=f}},host:{async call(method:string,params:any){
    if(method==='workspace.readContext')return {workspaceId:'web'}
    if(method==='workspace.list')return {workspaces:roots.map(path=>({id:basename(path),name:basename(path),path,branch:null,hostId:'local'}))}
    if(method==='editor.open'){opened.push(params);return {}}
    if(method==='workspace.open'){opened.push({shown:params.workspaceId});return {}}
  }}},{openFile:async()=>{throw Error('no window')}})
  const {id}=await handlers['workspaces.merge']({workspaceIds:['web','api']})
  assert.equal((await handlers['workspaces.list']({})).find((w:any)=>w.id===id).hasGraph,true)
  const summary=await handlers['graph.summary']({workspaceId:id})
  assert.equal(summary.stats.nodes,2);assert.equal(summary.workspaceId,id)
  await handlers['editor.open']({workspaceId:id,sourceFile:'api/a.py'})
  assert.deepEqual(opened,[{shown:'api'},{workspaceId:'api',path:join(home,'api','a.py')}],'the project is shown first: a tab opened in a project out of sight looks like nothing happened')
  opened.length=0;await handlers['editor.open']({workspaceId:id,sourceFile:'web/a.py'})
  assert.deepEqual(opened,[{workspaceId:'web',path:join(home,'web','a.py')}],'the project in sight is not switched to again')
  await assert.rejects(handlers['editor.open']({workspaceId:id,sourceFile:'api/../../web/a.py'}))
  await assert.rejects(handlers['graph.summary']({workspaceId:'merged:'+encodeURIComponent('/etc')}))
  assert.ok((await handlers['studio.poll']({workspaceId:id})).modified>0)
})
test('what was picked in one project is still picked after merging it with others, and back',async()=>{
  const roots:string[]=[]
  for(const name of ['shop','pay']){
    const root=join(home,name),location=graphLocation(root);roots.push(root)
    await put(root,{'src/a.py':''});await mkdir(dirname(location.file),{recursive:true})
    await writeFile(location.file,JSON.stringify({nodes:[n('f','src/a.py')],links:[]}))
    await writeFile(location.features,JSON.stringify({version:1,areas:[{id:'a0',name:name,kind:'app',folder:''}],
      units:[{id:'checkout',name:'checkout',kind:'domain',group:'',area:'a0',files:[0],entries:[],tests:[],also:[]}],links:[],files:[['src/a.py',1]]}))
  }
  const handlers:any={}
  activate({log(){},commands:{register(){}},panels:{handle:(k:string,f:any)=>{handlers[k]=f}},host:{async call(method:string){
    if(method==='workspace.readContext')return {workspaceId:'shop'}
    if(method==='workspace.list')return {workspaces:roots.map(path=>({id:basename(path),name:basename(path),path,branch:null,hostId:'local'}))}
  }}})
  const {id}=await handlers['workspaces.merge']({workspaceIds:['shop','pay']})
  const shopUnit=(await handlers['features.list']({workspaceId:id})).units.find((u:any)=>u.area.endsWith('/a0')&&u.id.startsWith(String(['pay','shop'].sort().indexOf('shop')))).id
  const into=await handlers['workspaces.carry']({from:'shop',to:id,nodeIds:['f','gone'],unitIds:['0/checkout'],folder:'src'})
  assert.deepEqual(into,{nodes:{f:'shop::f'},units:{'0/checkout':shopUnit},folder:'shop/src'})
  const back=await handlers['workspaces.carry']({from:id,to:'shop',nodeIds:['shop::f','pay::f'],unitIds:[shopUnit],folder:'pay/src'})
  assert.deepEqual(back,{nodes:{'shop::f':'f'},units:{[shopUnit]:'0/checkout'},folder:null})
  assert.deepEqual((await handlers['workspaces.carry']({from:'shop',to:id,unitIds:['*']})).units,{'*':'*'},'every domain stays every domain')
})
// A studio over whatever projects the test says are open in Orca right now.
async function studioOver(open:Array<{id:string,root:string}>){
  const handlers:any={}
  activate({log(){},commands:{register(){}},panels:{handle:(k:string,f:any)=>{handlers[k]=f}},host:{async call(method:string){
    if(method==='workspace.readContext')return {workspaceId:open[0]?.id}
    if(method==='workspace.list')return {workspaces:open.map(w=>({id:w.id,name:w.id,path:w.root,branch:null,hostId:'local'}))}
  }}})
  return handlers
}
async function project(name:string,label:string){
  const root=await realpath(await mkdtemp(join(home,name+'-'))),location=graphLocation(root)
  await put(root,{'src/a.py':''});await mkdir(dirname(location.file),{recursive:true})
  await writeFile(location.file,JSON.stringify({nodes:[{...n(label,'src/a.py'),label:label+'()'},{...n(label+'_next','src/a.py'),label:label+'_next()'}],links:[{source:label,target:label+'_next',relation:'calls'}]}))
  return {id:name,root}
}
const flowOf=(node:string)=>({lens:'flow',selectedNodeId:node,dagFocusNodeId:node,flow:{up:false,toggled:{},openAll:true}})
test('views saved in any project are listed together, with their text, and can be renamed and removed',async()=>{
  const a=await project('alpha','start'),b=await project('beta','other'),h=await studioOver([a,b])
  const view=flowOf('start')
  const {id}=await h['views.save']({workspaceId:'alpha',name:'how start works',memo:'next does the work',view})
  await h['views.save']({workspaceId:'beta',name:'other one',memo:'',view:flowOf('other')})
  const all=await h['views.list']({})
  assert.deepEqual(all.map((e:any)=>e.name).sort(),['how start works','other one'])
  const mine=all.find((e:any)=>e.id===id)
  assert.equal(mine.projectName,'alpha');assert.deepEqual(mine.roots,[a.root]);assert.equal(mine.lens,'flow')
  assert.deepEqual((await h['views.list']({project:b.root})).map((e:any)=>e.name),['other one'])
  const {entry,markdown}=await h['views.get']({id})
  assert.deepEqual(entry.view,view)
  assert.match(markdown,/# how start works/);assert.match(markdown,/next does the work/);assert.match(markdown,/start_next\(\)/);assert.match(markdown,/src\/a\.py/)
  assert.deepEqual(await h['views.update']({id,name:'renamed',memo:'new note'}),{ok:true})
  const after=await h['views.get']({id})
  assert.equal(after.entry.name,'renamed');assert.deepEqual(after.entry.view,view)
  assert.match(after.markdown,/# renamed/);assert.match(after.markdown,/new note/);assert.doesNotMatch(after.markdown,/next does the work/);assert.match(after.markdown,/start_next\(\)/)
  await h['views.update']({id,text:'## What I found\n\nstart_next does it all.'})
  const written=await h['views.get']({id})
  assert.match(written.markdown,/# renamed/);assert.match(written.markdown,/new note/);assert.match(written.markdown,/## What I found\n\nstart_next does it all\./);assert.doesNotMatch(written.markdown,/src\/a\.py/)
  await h['views.update']({id,memo:'memo again'})
  assert.match((await h['views.get']({id})).markdown,/start_next does it all/,'a hand written text stays through a memo change')
  await assert.rejects(h['views.update']({id,text:'x'.repeat(200_001)}),/200,000/)
  const replaced=await h['views.save']({workspaceId:'alpha',id,name:'replaced',memo:'',view})
  assert.match(replaced.warnings.join('\n'),/손으로 고친 글/)
  assert.match((await h['views.get']({id})).markdown,/src\/a\.py/,'the drawing saved again writes its text again')
  assert.equal((await h['views.save']({workspaceId:'alpha',id,name:'replaced',memo:'',view})).warnings,undefined)
  assert.equal((await h['views.get']({id})).entry.createdAt,entry.createdAt)
  await assert.rejects(h['views.save']({workspaceId:'alpha',id:'../x',name:'bad',view}))
  assert.deepEqual(await h['views.remove']({id}),{ok:true})
  assert.deepEqual((await h['views.list']({})).map((e:any)=>e.name),['other one'])
})
test('a view saved on merged projects opens from anywhere, merging them again if needed, and says which project is closed',async()=>{
  const a=await project('gamma','g'),b=await project('delta','d'),h=await studioOver([a,b])
  const {id:merged}=await h['workspaces.merge']({workspaceIds:['gamma','delta']})
  const {id}=await h['views.save']({workspaceId:merged,name:'both',memo:'',view:flowOf('g')})
  const [listed]=(await h['views.list']({project:a.root})).filter((e:any)=>e.id===id)
  assert.equal(listed.project,merged);assert.match(listed.projectName,/gamma.*delta|delta.*gamma/)
  const {MERGED_FILE}:any=await import('./location.mjs')
  await writeFile(MERGED_FILE,'[]\n')
  const opened=await h['views.open']({id})
  assert.equal(opened.workspaceId,merged);assert.equal(opened.entry.name,'both')
  assert.equal((await h['workspaces.list']({})).some((w:any)=>w.id===merged),true)
  const single=await h['views.save']({workspaceId:'gamma',name:'one',memo:'',view:flowOf('g')})
  assert.equal((await h['views.open']({id:single.id})).workspaceId,'gamma')
  const closed=await studioOver([a])
  await assert.rejects(closed['views.open']({id}),(e:any)=>e.message.includes(basename(b.root)))
})
test('views saved beside a project by the previous version move to the shared folder',async()=>{
  const a=await project('epsilon','e'),h=await studioOver([a])
  const old=join(graphLocation(a.root).directory,'saved')
  await mkdir(old,{recursive:true})
  await writeFile(join(old,'old-view-1.json'),JSON.stringify({v:1,id:'old-view-1',name:'from before',memo:'kept\n## not a heading',createdAt:5,updatedAt:6,project:a.root,lens:'flow',view:flowOf('e'),commit:null}))
  await writeFile(join(old,'old-view-1.md'),'# from before\n\n- 프로젝트: epsilon\n- 화면: 흐름\n- 저장: 1970-01-01T00:00:00.006Z\n\nkept\n## not a heading\n\n## 여기서 시작하는 흐름\n\n- e() — `src/a.py`\n')
  const found=(await h['views.list']({})).find((e:any)=>e.id==='old-view-1')
  assert.equal(found.name,'from before');assert.deepEqual(found.roots,[a.root]);assert.equal(found.projectName,basename(a.root))
  assert.equal((await h['views.open']({id:'old-view-1'})).workspaceId,'epsilon')
  await assert.rejects(readFile(join(old,'old-view-1.json')))
  await h['views.update']({id:'old-view-1',name:'renamed before',memo:'still kept'})
  const {markdown}=await h['views.get']({id:'old-view-1'})
  assert.match(markdown,/# renamed before/);assert.match(markdown,/still kept/);assert.match(markdown,/## 여기서 시작하는 흐름\n\n- e\(\)/)
  assert.doesNotMatch(markdown,/not a heading/)
})
test('overwriting a saved view from another project is refused, so it never moves',async()=>{
  const a=await project('zeta','z'),b=await project('eta','y'),h=await studioOver([a,b])
  const {id}=await h['views.save']({workspaceId:'zeta',name:'z flow',memo:'',view:flowOf('z')})
  await assert.rejects(h['views.save']({workspaceId:'eta',id,name:'y flow',memo:'',view:flowOf('y')}))
  const {entry}=await h['views.get']({id})
  assert.equal(entry.project,a.root);assert.equal(entry.name,'z flow')
})
test('a saved domain with no entry points lists its files in the text',async()=>{
  const a=await project('theta','t'),h=await studioOver([a])
  const {units}=await h['features.list']({workspaceId:'theta'})
  const unit=units.find((u:any)=>u.files>0)
  const {id}=await h['views.save']({workspaceId:'theta',name:'domain',memo:'',view:{lens:'features',featureId:unit.id,drawnUnitIds:[unit.id]}})
  assert.match((await h['views.get']({id})).markdown,/src\/a\.py/)
})
test('a note on code shows in its project and in any merge with it, wherever it was written',async()=>{
  const a=await project('iota','i'),b=await project('kappa','k'),h=await studioOver([a,b])
  const {id:merged}=await h['workspaces.merge']({workspaceIds:['iota','kappa']})
  assert.deepEqual(await h['notes.set']({workspaceId:'iota',id:'i',text:'  entry point  '}),{ok:true})
  const [ni,nk]=[basename(a.root),basename(b.root)]
  assert.deepEqual(await h['notes.set']({workspaceId:merged,id:`${nk}::k_next`,text:'does the work'}),{ok:true})
  const text=(list:any)=>Object.fromEntries(Object.entries(list.notes).map(([k,v]:any)=>[k,v.text]))
  assert.deepEqual(text(await h['notes.list']({workspaceId:merged})),{[`${ni}::i`]:'entry point',[`${nk}::k_next`]:'does the work'})
  assert.deepEqual(text(await h['notes.list']({workspaceId:'kappa'})),{k_next:'does the work'})
  await assert.rejects(h['notes.set']({workspaceId:'iota',id:'nowhere',text:'x'}))
  await h['notes.set']({workspaceId:'iota',id:'i',text:''})
  assert.deepEqual(text(await h['notes.list']({workspaceId:'iota'})),{})
})
test('a note follows its code when the graph is built again, and is kept apart when the code is gone',async()=>{
  const a=await project('lambda','l'),h=await studioOver([a])
  await h['notes.set']({workspaceId:'lambda',id:'l',text:'start here'})
  await h['notes.set']({workspaceId:'lambda',id:'l_next',text:'goes away'})
  const location=graphLocation(a.root)
  await writeFile(location.file,JSON.stringify({nodes:[{...n('a_py_l','src/a.py'),label:'l()'},{...n('b_py_l_next','src/b.py'),label:'l_next()'}],links:[]}))
  await h['graph.reload']({workspaceId:'lambda'})
  const {notes,orphans}=await h['notes.list']({workspaceId:'lambda'})
  assert.deepEqual(Object.keys(notes),['a_py_l']);assert.equal(notes.a_py_l.text,'start here')
  assert.deepEqual(orphans.map((o:any)=>[o.label,o.file,o.text]),[['l_next()','src/a.py','goes away']],'another file with the same name is not the same code')
  assert.deepEqual(await h['notes.remove']({key:orphans[0].key}),{ok:true})
  assert.deepEqual((await h['notes.list']({workspaceId:'lambda'})).orphans,[])
})
test('a saved view carries the notes on the code it shows',async()=>{
  const a=await project('mu','m'),h=await studioOver([a])
  await h['notes.set']({workspaceId:'mu',id:'m_next',text:'the real work'})
  const {id}=await h['views.save']({workspaceId:'mu',name:'noted',memo:'',view:flowOf('m')})
  assert.match((await h['views.get']({id})).markdown,/## 메모\n\n- `m_next\(\)` \(`src\/a\.py`\): the real work/)
})
test('a saved drawing of several starts carries what is around each of them',async()=>{
  const a=await project('nu2','s'),h=await studioOver([a])
  await h['notes.set']({workspaceId:'nu2',id:'s_next',text:'second start'})
  const view={lens:'dag',dagMode:'ego',dagFocusNodeId:'s',dagStartIds:['s','s_next'],selectedNodeId:'s',pinned:[]}
  const {id}=await h['views.save']({workspaceId:'nu2',name:'both',memo:'',view})
  const text=(await h['views.get']({id})).markdown
  assert.match(text,/시작점 2개/);assert.match(text,/second start/)
})
test('comments are read from the source of the code they sit on, in a merge too',async()=>{
  const a=await project('nu','v'),h=await studioOver([a])
  await writeFile(join(a.root,'src/a.py'),'"""The module."""\n# Starts it.\ndef v():\n    """Not the module\'s."""\n')
  const location=graphLocation(a.root)
  await writeFile(location.file,JSON.stringify({nodes:[{...n('file','src/a.py'),label:'a.py',source_location:'L1'},{...n('v','src/a.py'),label:'v()',source_location:'L3'},{...n('w','src/a.py'),label:'w()',source_location:'L4'},{...n('out','../x.py'),label:'out()',source_location:'L1'}],links:[]}))
  await h['graph.reload']({workspaceId:'nu'})
  assert.deepEqual(await h['graph.comments']({workspaceId:'nu',ids:['file','v','w','out','nowhere']}),{file:'The module.',v:"Not the module's.\n---\nStarts it."})
  const b=await project('xi','x'),both=await studioOver([a,b])
  const {id:merged}=await both['workspaces.merge']({workspaceIds:['nu','xi']})
  assert.deepEqual(await both['graph.comments']({workspaceId:merged,ids:[`${basename(a.root)}::v`]}),{[`${basename(a.root)}::v`]:"Not the module's.\n---\nStarts it."})
})
test('drawn code is compared with main as a pull request shows it, in a merge too',async()=>{
  const a=await project('df','keep'),h=await studioOver([a])
  const git=(...args:string[])=>execFileSync('git',['-C',a.root,'-c','user.name=t','-c','user.email=t@t','-c','commit.gpgsign=false',...args],{stdio:'pipe'})
  await put(a.root,{'src/a.py':'def keep(x):\n    return x\n\ndef change(x):\n    y = x + 1\n    return y\n\ndef gone(x):\n    return x * 2\n','src/other.py':'z = 1\n'})
  git('init','-q','-b','main');git('add','.');git('commit','-qm','base')
  const bare=a.root+'-origin.git'
  execFileSync('git',['clone','-q','--bare',a.root,bare],{stdio:'pipe'});git('remote','add','origin',bare);git('fetch','-q','origin');git('checkout','-qb','work')
  // Committed on the branch, and edited without committing: both are the branch's change.
  await put(a.root,{'src/a.py':'def keep(x):\n    return x\n\ndef change(x):\n    y = x + 2\n    return y\n\ndef fresh(x):\n    return x\n'});git('commit','-qam','work')
  await put(a.root,{'src/new.py':'def made():\n    pass\n','src/other.py':'z = 2\n'})
  await writeFile(graphLocation(a.root).file,JSON.stringify({nodes:[{...n('file','src/a.py'),label:'a.py',source_location:'L1'},{...n('keep','src/a.py'),label:'keep()',source_location:'L1'},{...n('change','src/a.py'),label:'change()',source_location:'L4'},{...n('fresh','src/a.py'),label:'fresh()',source_location:'L8'},{...n('made','src/new.py'),label:'made()',source_location:'L1'}],links:[]}))
  await h['graph.reload']({workspaceId:'df'})
  const d=await h['graph.diff']({workspaceId:'df',ids:['file','keep','change','fresh','made']})
  assert.equal(d.projects[0].ref,'origin/main');assert.equal(d.projects[0].fetched,true)
  assert.deepEqual([d.projects[0].branch,d.projects[0].ahead,d.projects[0].behind],['work',1,0],'the branch and how far it is from main')
  assert.equal(d.nodes.keep,undefined,'code that did not change is left out')
  assert.equal(d.nodes.change.status,'modified')
  assert.deepEqual(d.nodes.change.lines.filter((l:any)=>l[0]!==' ').map((l:any)=>l[0]+l[3]),['-    y = x + 1','+    y = x + 2'])
  assert.equal(d.nodes.fresh.status,'added');assert.equal(d.nodes.made.whole,true,'a file Git does not know yet is all new')
  assert.equal(d.files['src/a.py'].status,'modified');assert.deepEqual(d.files['src/a.py'].removed.map((r:any)=>[r.name,r.line,r.lines]),[['gone',8,['def gone(x):','    return x * 2']]])
  assert.equal(d.files['src/new.py'].status,'added')
  assert.deepEqual(d.projects[0].outside,[{path:'src/other.py',status:'M'}],'changed files with no card are listed')
  const b=await project('dg','other'),both=await studioOver([a,b])
  const {id:merged}=await both['workspaces.merge']({workspaceIds:['df','dg']})
  const m=await both['graph.diff']({workspaceId:merged,ids:[`${basename(a.root)}::change`,`${basename(b.root)}::other`]})
  assert.equal(m.nodes[`${basename(a.root)}::change`].status,'modified');assert.ok(m.files[`${basename(a.root)}/src/a.py`])
  assert.match(m.projects.find((p:any)=>p.project===basename(b.root)).error,/main 브랜치를 찾지 못했습니다/,'a project outside Git says so')
})
test('the code of a node is read from its source, in a merge too, and never from outside the project',async()=>{
  const a=await project('cu','c'),h=await studioOver([a])
  await writeFile(join(a.root,'src/a.py'),'import os\n\n@cached\ndef c(x):\n    return x\n\ndef d():\n    pass\n')
  const location=graphLocation(a.root)
  await writeFile(location.file,JSON.stringify({nodes:[{...n('file','src/a.py'),label:'a.py',source_location:'L1'},{...n('c','src/a.py'),label:'c()',source_location:'L4'},{...n('out','../x.py'),label:'out()',source_location:'L1'},{id:'table:t',label:'t',file_type:'table'}],links:[]}))
  await h['graph.reload']({workspaceId:'cu'})
  assert.deepEqual(await h['graph.code']({workspaceId:'cu',id:'c'}),{file:'src/a.py',start:3,lines:['@cached','def c(x):','    return x'],more:false})
  assert.equal((await h['graph.code']({workspaceId:'cu',id:'file'})).lines.length,8,'a file is shown from its top')
  await assert.rejects(h['graph.code']({workspaceId:'cu',id:'out'}),/읽을 수 없습니다/)
  await assert.rejects(h['graph.code']({workspaceId:'cu',id:'table:t'}),/찾을 수 없습니다/)
  const b=await project('du','d'),both=await studioOver([a,b])
  const {id:merged}=await both['workspaces.merge']({workspaceIds:['cu','du']})
  assert.equal((await both['graph.code']({workspaceId:merged,id:`${basename(a.root)}::c`})).start,3)
})
test('a note moved to code that has its own note does not overwrite it',async()=>{
  const a=await project('omicron','o'),h=await studioOver([a])
  await h['notes.set']({workspaceId:'omicron',id:'o',text:'older'})
  const location=graphLocation(a.root)
  await writeFile(location.file,JSON.stringify({nodes:[{...n('a_py_o','src/a.py'),label:'o()'}],links:[]}))
  await h['graph.reload']({workspaceId:'omicron'})
  await h['notes.set']({workspaceId:'omicron',id:'a_py_o',text:'newer'})
  const {notes,orphans}=await h['notes.list']({workspaceId:'omicron'})
  assert.equal(notes.a_py_o.text,'newer');assert.deepEqual(orphans.map((o:any)=>o.text),['older'])
  assert.equal((await h['notes.list']({workspaceId:'omicron'})).notes.a_py_o.text,'newer')
})
test('notes and comments do not need the whole merged graph, and a pipe in the project is not read',async()=>{
  const a=await project('pi','p'),b=await project('rho','r'),h=await studioOver([a,b])
  const {id:merged}=await h['workspaces.merge']({workspaceIds:['pi','rho']})
  const name=basename(b.root)
  await h['notes.set']({workspaceId:merged,id:`${name}::r`,text:'kept'})
  execFileSync('mkfifo',[join(b.root,'src/pipe.py')])
  const location=graphLocation(b.root)
  await writeFile(location.file,JSON.stringify({nodes:[{...n('r','src/a.py'),label:'r()'},{...n('pipe','src/pipe.py'),label:'pipe()',source_location:'L1'}],links:[]}))
  await h['graph.reload']({workspaceId:merged})
  const read=h['graph.comments']({workspaceId:merged,ids:[`${name}::pipe`]})
  assert.deepEqual(await Promise.race([read,later(3000).then(()=>'stuck')]),{})
  // The other project's graph can no longer be read, so the merged graph cannot be built; its notes still show.
  await writeFile(graphLocation(a.root).file,'{not json')
  await h['graph.reload']({workspaceId:merged})
  assert.deepEqual(Object.keys((await h['notes.list']({workspaceId:merged})).notes),[`${name}::r`])
})
const later=(ms:number)=>new Promise(done=>setTimeout(done,ms))
test('a file is opened by the path Orca knows its project by, even through a link',async()=>{
  const real=join(home,'clones','shop'),linked=join(home,'atlas');await put(real,{'a.py':''});await mkdir(linked,{recursive:true});await symlink(real,join(linked,'shop'))
  const handlers:any={},opened:any[]=[]
  activate({log(){},commands:{register(){}},panels:{handle:(k:string,f:any)=>{handlers[k]=f}},host:{async call(method:string,params:any){
    if(method==='workspace.readContext')return {workspaceId:'shop'}
    if(method==='workspace.list')return {workspaces:[{id:'shop',name:'shop',path:join(linked,'shop'),branch:null,hostId:'local'}]}
    if(method==='editor.open'){opened.push(params);return {}}
  }}},{openFile:async(file:string,worktree:string,line?:number)=>{opened.push({file,worktree,line})}})
  const r=await handlers['editor.open']({workspaceId:'shop',sourceFile:'a.py',line:7})
  assert.deepEqual(opened,[{file:join(linked,'shop','a.py'),worktree:join(linked,'shop'),line:7}],'opened at its line by the orca command, in the project Orca knows')
  assert.match(r.note,/a\.py:7/)
})
test('a table shows the columns of its database where code shows comments, in a merge too',async()=>{
  const {SCHEMA_FILE}:any=await import('./location.mjs')
  await writeFile(SCHEMA_FILE,JSON.stringify({version:1,databases:{shop:{tables:{shop_order:[['id','bigint','PRI']],shop_item:[['id','bigint','PRI']]},references:[]},ops:{tables:{shop_order:[['id','int','PRI']]},references:[]}}}))
  try{
    const table=(name:string)=>({id:'table:'+name,label:name,file_type:'table',source_file:'src/a.py',source_location:'L1',community:0,_origin:'table'})
    const made=async(name:string,label:string)=>{const p=await project(name,label);await writeFile(graphLocation(p.root).backend,JSON.stringify({version:3,nodes:[table('shop_order'),table('shop_item')],links:[{source:label,target:'table:shop_order',relation:'stored_in'},{source:label,target:'table:shop_item',relation:'stored_in'}],calls:[],tasks:{}}));return p}
    const a=await made('pi','p'),h=await studioOver([a])
    assert.deepEqual(await h['graph.comments']({workspaceId:'pi',ids:['table:shop_order']}),{'table:shop_order':'DB shop · 컬럼 1개\nid bigint (PK)'},'the database holding most of its tables')
    const drawn=await h['graph.cards']({workspaceId:'pi',nodeId:'p',mode:'ego',depth:1})
    const order=drawn.cards.find((c:any)=>c.file==='DB/shop/shop_order')
    assert.equal(order.database,'shop');assert.equal(order.columnCount,1);assert.deepEqual(order.columns,[{name:'id',type:'bigint',pk:true,ref:null}],'a table card lists its columns')
    assert.ok(drawn.cards.find((c:any)=>c.file==='DB/shop/shop_item'),'each table its own card')
    const b=await made('rho','r'),both=await studioOver([a,b])
    const {id:merged}=await both['workspaces.merge']({workspaceIds:['pi','rho']})
    assert.deepEqual(await both['graph.comments']({workspaceId:merged,ids:['table:shop.shop_order']}),{'table:shop.shop_order':'DB shop · 컬럼 1개\nid bigint (PK)'})
    // A note on the table both share is kept with each project, and shown once on the merged table.
    const text=(list:any)=>Object.fromEntries(Object.entries(list.notes).map(([k,v]:any)=>[k,v.text]))
    assert.deepEqual(await both['notes.set']({workspaceId:merged,id:'table:shop.shop_order',text:'audit log'}),{ok:true})
    assert.deepEqual(text(await both['notes.list']({workspaceId:merged})),{'table:shop.shop_order':'audit log'})
    assert.deepEqual(text(await both['notes.list']({workspaceId:'rho'})),{'table:shop_order':'audit log'})
    await both['notes.set']({workspaceId:'pi',id:'table:shop_item',text:'items'})
    assert.deepEqual(text(await both['notes.list']({workspaceId:merged})),{'table:shop.shop_order':'audit log','table:shop.shop_item':'items'})
    await assert.rejects(both['notes.set']({workspaceId:merged,id:'table:shop.nowhere',text:'x'}))
    await both['notes.set']({workspaceId:merged,id:'table:shop.shop_order',text:''})
    assert.deepEqual(text(await both['notes.list']({workspaceId:merged})),{'table:shop.shop_item':'items'})
  }finally{await rm(SCHEMA_FILE,{force:true})}
})

test('after an update, a graph whose code moved since it was read is named stale, and a current one is not',async()=>{
  const root=await mkdtemp(join(home,'p-'))
  const before={'app/repo.py':'def use_approval():\n    pass\n\ndef write():\n    pass\n','app/other.py':'class Kept:\n    pass\n'}
  await put(root,{...before,'graph.json':JSON.stringify(graphOf(before))})
  const check=()=>execFileSync('python3',['-I',script,root,join(root,'graph.json'),join(root,'out.json'),'--check'],{encoding:'utf8'})
  assert.doesNotMatch(check(),/stale/)
  // The file changed, and the graph kept what it read before.
  await put(root,{'app/repo.py':'import os\n\n\nclass Repo:\n    pass\n\n\ndef write():\n    pass\n\ndef use_approval():\n    pass\n'})
  assert.match(check(),/^stale: 1 files: app\/repo\.py$/m)
  // Without the flag nothing is checked.
  assert.doesNotMatch(execFileSync('python3',['-I',script,root,join(root,'graph.json'),join(root,'out.json')],{encoding:'utf8'}),/stale/)
  // What still looks off right after a full read is how graphify names it, and is let be from then on.
  execFileSync('python3',['-I',script,root,join(root,'graph.json'),join(root,'out.json'),'--settle'])
  assert.deepEqual(JSON.parse(await readFile(join(root,'stale-ignore.json'),'utf8')),['app/repo.py'])
  assert.doesNotMatch(check(),/stale/)
  // A name read where a bracket opens is found in the lines after it.
  const spread={'app/hooks.ts':'export const {\n  getQueryKey,\n  useQueryHook,\n} = make()\n'}
  const graph={nodes:[{id:'k',label:'getQueryKey',source_file:'app/hooks.ts',source_location:'L1'},{id:'q',label:'useQueryHook',source_file:'app/hooks.ts',source_location:'L1'}],links:[]}
  await put(root,{...spread,'graph.json':JSON.stringify(graph)})
  await rm(join(root,'stale-ignore.json'))
  assert.doesNotMatch(check(),/stale/)
})

test('a view with more starts and pins than the text spells out keeps them all, names the rest, and says so',async()=>{
  const root=await realpath(await mkdtemp(join(home,'many-'))),location=graphLocation(root)
  await put(root,{'src/a.py':''});await mkdir(dirname(location.file),{recursive:true})
  const ids=Array.from({length:34},(_,i)=>`f${i}`)
  await writeFile(location.file,JSON.stringify({nodes:ids.map(id=>({...n(id,`src/${id}.py`),label:id+'()',source_location:'L3'})),links:ids.slice(1).map((id,i)=>({source:ids[i],target:id,relation:'calls'}))}))
  const h=await studioOver([{id:'many',root}])
  const starts=ids.slice(0,10),pinned=[...ids.map(id=>({id,label:id})),{id:'gone',label:'gone'}]
  const r=await h['views.save']({workspaceId:'many',name:'lots',memo:'',view:{lens:'dag',dagMode:'ego',dagFocusNodeId:'f0',dagStartIds:starts,pinned}})
  assert.equal(r.warnings.length,3)
  assert.match(r.warnings[0],/그래프에 없는 코드 1개.*gone/);assert.match(r.warnings[1],/시작점 앞 8개.*나머지 2개/);assert.match(r.warnings[2],/핀 앞 30개.*나머지 5개/)
  const {entry,markdown}=await h['views.get']({id:r.id})
  assert.equal(entry.view.pinned.length,35);assert.equal(entry.view.dagStartIds.length,10)
  assert.match(markdown,/### 나머지 시작점 2개\n\n- f8\(\) — `src\/f8\.py:3`\n- f9\(\)/)
  assert.match(markdown,/### 나머지 핀 5개\n\n- f30\(\)[^\n]*\n- f31\(\)[^\n]*\n- f32\(\)[^\n]*\n- f33\(\)[^\n]*\n- gone \(그래프에 없음\)/)
  assert.equal((await h['views.save']({workspaceId:'many',name:'few',memo:'',view:{lens:'flow',dagFocusNodeId:'f0',selectedNodeId:'f0'}})).warnings,undefined)
})

test('a model from a package outside the project is drawn to the table the person named for it',async()=>{
  const files={
    'app/repos.py':'from birdview.audit.models import AuditLog\nfrom birdview.audit import models as audit\nfrom app.local import Local\n\nclass WriteRepository:\n    def save(self, row):\n        AuditLog.objects.create(**row)\n\nclass ReadRepository:\n    def read(self):\n        return audit.AuditLog.objects.all()\n\ndef other():\n    return Local()\n',
    'app/local.py':'class Local:\n    pass\n'}
  const root=await mkdtemp(join(home,'p-'))
  await put(root,{...files,'graph.json':JSON.stringify(graphOf(files)),'map.json':JSON.stringify({'birdview.audit.models.AuditLog':'birdview_standard_audit_log',Local:'not_this_one'})})
  const run=(...flags:string[])=>{execFileSync('python3',['-I',script,root,join(root,'graph.json'),join(root,'out.json'),...flags]);return JSON.parse(execFileSync('cat',[join(root,'out.json')],{encoding:'utf8'}))}
  const out=run(`--tables=${join(root,'map.json')}`)
  const to=(source:string)=>out.links.filter((l:any)=>l.source===source&&l.relation==='queries').map((l:any)=>l.target)
  assert.deepEqual(to('app/repos.py:save'),['table:birdview_standard_audit_log'])
  assert.deepEqual(to('app/repos.py:read'),['table:birdview_standard_audit_log'],'through the module it was imported with')
  assert.deepEqual(to('app/repos.py:other'),[],'a class of the project itself is never taken for an outside one')
  assert.equal(out.nodes.find((n:any)=>n.id==='table:birdview_standard_audit_log').label,'birdview_standard_audit_log')
  // Without the pairs, nothing outside is drawn.
  assert.equal(run().links.some((l:any)=>l.target==='table:birdview_standard_audit_log'),false)
})
test('the outside models are kept per project, checked, and removed with an empty table',async()=>{
  const a=await project('sigma','s'),h=await studioOver([a])
  assert.deepEqual(await h['tables.map']({workspaceId:'sigma'}),{pairs:{}})
  assert.deepEqual(await h['tables.map']({workspaceId:'sigma',model:'AuditLog',table:'audit_log'}),{pairs:{AuditLog:'audit_log'}})
  assert.deepEqual(JSON.parse(await readFile(graphLocation(a.root).tables,'utf8')),{AuditLog:'audit_log'})
  await assert.rejects(h['tables.map']({workspaceId:'sigma',model:'Audit Log',table:'x'}))
  await assert.rejects(h['tables.map']({workspaceId:'sigma',model:'AuditLog',table:'drop table; x'}))
  const {id:merged}=await h['workspaces.merge']({workspaceIds:['sigma']}).catch(()=>({id:'merged:x'}))
  await assert.rejects(h['tables.map']({workspaceId:merged,model:'A',table:'b'}))
  assert.deepEqual(await h['tables.map']({workspaceId:'sigma',model:'AuditLog',table:''}),{pairs:{}})
})
test('a table has the columns its model declares, and its foreign keys point to other tables',async()=>{
  const r=await analyse({
    'shop/models.py':['from django.db import models','from model_utils.models import TimeStampedModel','class Base(models.Model):','    note = models.TextField(blank=True)','    class Meta:','        abstract = True',
      'class User(models.Model):','    email = models.EmailField(max_length=120, unique=True)',
      'class Order(Base, TimeStampedModel):','    code = models.CharField(max_length=40, primary_key=True)','    buyer = models.ForeignKey(User, on_delete=models.CASCADE, db_column="buyer")',
      '    parent = models.ForeignKey("self", null=True, on_delete=models.SET_NULL)','    tags = models.ManyToManyField(User, related_name="+")','    objects = OrderManager()','    class Meta:','        db_table = "shop_order"',''].join('\n'),
    'ledger/tables.py':['from sqlalchemy import Column, ForeignKey, Integer, String','class Entry(Base):','    __tablename__ = "ledger_entry"','    id = Column(Integer, primary_key=True)','    order_code = Column(String(40), ForeignKey("shop_order.code"))',''].join('\n')})
  const table=(label:string)=>r.nodes.find((x:any)=>x.label===label)
  assert.deepEqual(table('shop_order').columns,[['created','DateTimeField',false,null],['modified','DateTimeField',false,null],['note','TextField',false,null],
    ['code','CharField(40)',true,null],['buyer','ForeignKey',false,'shop_user.id'],['parent_id','ForeignKey',false,'shop_order.id']],'a base before the model, a key of its own, many to many left out')
  assert.deepEqual(table('shop_user').columns,[['id','AutoField',true,null],['email','EmailField(120)',false,null]],'an id when none is declared')
  assert.ok(r.has('table:shop_order','references','table:shop_user'),'a foreign key between tables')
  assert.equal(r.links.find((l:any)=>l.relation==='references').context,'buyer → id')
  assert.deepEqual(table('ledger_entry').columns,[['id','Integer',true,null],['order_code','String',false,'shop_order.code']])
})
test('a model on a base from a package outside the project is still a table: by its db_table or its Django fields, not a form or serializer',async()=>{
  const r=await analyse({
    'pay/models.py':['from django.db import models','from company.db import CommonModel','class OrderRecord(CommonModel):','    code = models.CharField(max_length=8)','    class Meta:','        managed = False','        db_table = "order_record"',
      'class Ledger(CommonModel):','    amount = models.IntegerField()','class Abstract(CommonModel):','    note = models.TextField()','    class Meta:','        abstract = True',
      'class Kept(Abstract):','    pass','class Named(CommonModel):','    class Meta:','        db_table = "named_only"',''].join('\n'),
    'pay/forms.py':['from django import forms','from company.forms import BaseForm','class PayForm(BaseForm):','    code = forms.CharField()',''].join('\n'),
    'pay/serializers.py':['from rest_framework import serializers','class PaySerializer(serializers.Serializer):','    code = serializers.CharField()','    class Meta:','        fields = ["code"]',''].join('\n'),
    'pay/other.py':['from company.base import Thing','from company import models','class Mine(Thing):','    x = models.CharField()',''].join('\n')})
  const tables=r.nodes.filter((x:any)=>x.file_type==='table').map((x:any)=>x.label).sort()
  assert.deepEqual(tables,['named_only','order_record','pay_kept','pay_ledger'],'abstract left out; forms, serializers and another package\'s models are not tables')
  assert.ok(r.links.some((l:any)=>l.relation==='stored_in'&&l.target==='table:order_record'))
  assert.deepEqual(r.nodes.find((x:any)=>x.label==='order_record').columns.map((c:any)=>c[0]),['id','code'])
})
test('a backend file from an older version is written again once, so table cards get their columns',async()=>{
  const p=await project('sigma','s'),location=graphLocation(p.root)
  const files={'shop/models.py':'from django.db import models\nclass Order(models.Model):\n    code = models.CharField(max_length=8)\n','shop/views.py':'from shop.models import Order\ndef s():\n    Order.objects.all()\n'}
  await put(p.root,files)
  await writeFile(location.file,JSON.stringify(graphOf(files)))
  // Written before tables had columns: no version.
  await writeFile(location.backend,JSON.stringify({nodes:[{id:'table:shop_order',label:'shop_order',file_type:'table',source_file:'shop/models.py',source_location:'L2',community:0,_origin:'table'}],links:[{source:'shop/views.py:s',target:'table:shop_order',relation:'queries'}],calls:[],tasks:{}}))
  const h=await studioOver([p])
  const drawn=await h['graph.cards']({workspaceId:'sigma',nodeId:'shop/views.py:s',mode:'ego',depth:2})
  const order=drawn.cards.find((c:any)=>c.file==='DB/shop_order')
  assert.equal(order.columnsFrom,'code');assert.deepEqual(order.columns.map((c:any)=>c.name),['id','code'])
  assert.match(await readFile(location.backend,'utf8'),/^\{"version": 3/)
})
