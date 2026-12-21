import {assert,test} from 'orca/testing'
import {execFileSync} from 'node:child_process'
import {mkdir,mkdtemp,readFile,readdir,realpath,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {basename,dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'

const home=await realpath(await mkdtemp(join(tmpdir(),'graph-features-')))
process.env.HOME=home
process.on('exit',()=>{try{execFileSync('/bin/rm',['-rf',home])}catch{}})
const {graphLocation}:any=await import('./location.mjs')
const {default:activate}:any=await import('./worker.mjs')
const script=join(dirname(fileURLToPath(import.meta.url)),'features.py')
const put=async(root:string,files:Record<string,string>)=>{for(const [name,text] of Object.entries(files)){await mkdir(dirname(join(root,name)),{recursive:true});await writeFile(join(root,name),text)}}

// One node per file and per class or function; `uses` are `from > to` file pairs.
function graphOf(files:Record<string,string>,uses:string[]=[]){
  const nodes=Object.entries(files).filter(([f])=>!f.endsWith('.json')).flatMap(([file,text])=>[
    {id:file,label:basename(file),source_file:file,source_location:'L1'},
    ...[...text.matchAll(/(class|function|def) (\w+)/g)].map(m=>({id:`${file}:${m[2]}`,label:m[1]==='class'?m[2]:m[2]+'()',source_file:file,source_location:'L1',_callable:true,_callable_class:m[1]==='class'}))])
  return {nodes,links:uses.map(u=>{const [source,target,relation='imports']=u.split(' > ');return {source,target,relation}})}
}
async function split(files:Record<string,string>,uses:string[]=[],backend:any={}){
  const root=await realpath(await mkdtemp(join(home,'p-')));await put(root,files)
  const out=await mkdtemp(join(home,'out-'));await put(out,{'graph.json':JSON.stringify(graphOf(files,uses)),'backend.json':JSON.stringify(backend)})
  execFileSync('python3',['-I',script,root,join(out,'graph.json'),join(out,'backend.json'),join(out,'features.json')])
  const r=JSON.parse(await readFile(join(out,'features.json'),'utf8')),name=(i:number)=>r.files[i][0]
  const unit=(n:string)=>{const u=r.units.find((u:any)=>u.name===n);return u&&{...u,files:u.files.map(name),tests:u.tests.map(name),also:(u.also??[]).map(([i,users]:number[])=>[name(i),users])}}
  return {...r,unit,names:(kind:string)=>r.units.filter((u:any)=>u.kind===kind).map((u:any)=>u.name).sort()}
}

test('Django is split into domains, with internal addresses kept apart, a second mount folded in, and tables no entry',async()=>{
  const endpoint=(label:string)=>({id:label,label,source_file:'shop/urls.py',_origin:'backend'}),to=(source:string,target:string)=>({source,target,relation:'routes_to'})
  const r=await split({'manage.py':'import django','shop/urls.py':'','shop/settings.py':'','shop/wsgi.py':'','core/db.py':'','apps/__init__.py':'',
    'apps/orders/models.py':'class Order','apps/orders/views.py':'class OrderView','apps/orders/internal/views.py':'class Admin','apps/orders/tests/test_a.py':'def test_a','apps/web/internal/views.py':'class Web'},
    ['apps/orders/views.py > core/db.py'],{nodes:[...['GET /v14/orders','GET /orders','GET /v14/internal/orders'].map(endpoint),{id:'table:orders_order',label:'orders_order',source_file:'apps/orders/models.py',file_type:'table',_origin:'table'}],
    links:[to('GET /v14/orders','apps/orders/views.py:OrderView'),to('GET /orders','apps/orders/views.py:OrderView'),to('GET /v14/internal/orders','apps/orders/internal/views.py:Admin')]})
  assert.deepEqual(r.names('domain'),['orders','web'])
  const orders=r.unit('orders')
  assert.deepEqual(orders.entries.map((e:any)=>[e.label,e.part,e.also]),[['GET /v14/orders','public',['/orders']],['GET /v14/internal/orders','internal',undefined]])
  assert.deepEqual(orders.tests,['apps/orders/tests/test_a.py']);assert.ok(!orders.files.includes('apps/orders/tests/test_a.py'))
  assert.deepEqual(r.links.map((l:any)=>l[1].split(':')[1]),['core'])
})
test('FastAPI domains follow the route files and take the code named after them, not the files that name tables',async()=>{
  const r=await split({'app/main.py':'','app/routes/items.py':'def read','app/services/item.py':'def find','app/db.py':''},['app/routes/items.py > app/db.py'],
    {nodes:[{id:'GET /items',label:'GET /items',source_file:'app/routes/items.py',_origin:'backend'},{id:'table:item',label:'item',source_file:'app/db.py',file_type:'table',_origin:'table'}],links:[{source:'GET /items',target:'app/routes/items.py:read',relation:'routes_to'}]})
  assert.deepEqual(r.names('domain'),['items']);assert.ok(r.unit('items').files.includes('app/services/item.py'))
})
test('a monorepo is split by workspace and page; only code one page uses belongs to it',async()=>{
  const r=await split({'package.json':'{"workspaces":["apps/*","libs/*"]}','apps/shop/package.json':'{"dependencies":{"next":"1"}}','libs/ui/package.json':'{"main":"i.ts","dependencies":{"react":"1"}}','libs/ui/index.html':'','libs/ui/i.ts':'',
    'apps/shop/src/pages/_app.tsx':'','apps/shop/src/pages/api/health.ts':'','apps/shop/src/pages/cart/index.tsx':'function CartPage','apps/shop/src/pages/order/[id].tsx':'function OrderPage',
    'apps/shop/src/parts/index.ts':'','apps/shop/src/parts/Cart.tsx':'','apps/shop/src/parts/Order.tsx':'','apps/shop/src/parts/Price.tsx':'','apps/shop/src/parts/Cart.test.tsx':''},
    ['apps/shop/src/pages/cart/index.tsx > apps/shop/src/parts/index.ts > imports_from','apps/shop/src/pages/cart/index.tsx > apps/shop/src/parts/Cart.tsx','apps/shop/src/parts/index.ts > apps/shop/src/parts/Cart.tsx > re_exports','apps/shop/src/parts/index.ts > apps/shop/src/parts/Order.tsx > re_exports',
     'apps/shop/src/pages/order/[id].tsx > apps/shop/src/parts/Order.tsx','apps/shop/src/parts/Cart.tsx > apps/shop/src/parts/Price.tsx','apps/shop/src/parts/Order.tsx > apps/shop/src/parts/Price.tsx','apps/shop/src/parts/Cart.tsx > libs/ui/i.ts','apps/shop/src/parts/Cart.tsx > apps/shop/src/parts/Cart.test.tsx > calls'])
  assert.deepEqual(r.names('page'),['/cart','/order/[id]']);assert.deepEqual(r.areas.map((a:any)=>a.kind).sort(),['library','web'])
  assert.deepEqual(r.unit('/cart').files,['apps/shop/src/pages/cart/index.tsx','apps/shop/src/parts/Cart.tsx'])
  assert.deepEqual(r.unit('/cart').also,[['apps/shop/src/parts/Price.tsx',2]]);assert.equal(r.unit('/cart').entries[0].label,'CartPage')
})
test('apps without Next use the page files of their pages or routes folder',async()=>{
  const spa=await split({'package.json':'{"dependencies":{"react":"1"}}','src/pages/user/list/UserListPage.tsx':'','src/pages/user/list/helper.tsx':'','src/pages/user/list/components/Row.tsx':'','src/pages/route-tree.tsx':''})
  assert.deepEqual(spa.names('page'),['/user/list']);assert.ok(spa.unit('/user/list').files.includes('src/pages/user/list/components/Row.tsx'))
  const routes=await split({'package.json':'{"dependencies":{"react":"1"}}','src/routes/_layout.tsx':'','src/routes/_layout/index.tsx':'','src/routes/_layout/items.tsx':''})
  assert.deepEqual(routes.names('page'),['/','/items'])
})
test('iOS and Android screens are the folders of their controllers; React Native hosts are one screen each',async()=>{
  const ios=await split({'App/Scenes/Main/Home/HomeViewController.swift':'class HomeViewController','App/Scenes/Main/Home/Tabs/Ranking/RankingViewController.swift':'class RankingViewController','App/Scenes/Features/Product/Detail/ViewControllers/DetailViewController.swift':'class DetailViewController',
    'App/Scenes/Features/Product/Detail/Views/Cell.swift':'class Cell','App/ReactNative/Screens/BenefitViewController.swift':'class BenefitViewController { moduleName: "BenefitScreen" }','App/Data/Api.swift':'class Api'})
  assert.deepEqual(ios.names('screen'),['Benefit','Detail','Home','Ranking']);assert.equal(ios.unit('Detail').group,'Features/Product');assert.equal(ios.unit('Detail').files.length,2)
  assert.equal(ios.unit('Benefit').entries[0].opens,'BenefitScreen');assert.deepEqual(ios.names('shared'),['App/Data'])
  const tabs=await split(Object.fromEntries(['TabBar','Home/Home','Benefit/Benefit','Mypage/Screens/Setting/Setting'].map(n=>[`App/Scenes/Main/${n}ViewController.swift`,`class ${basename(n)}ViewController`]).concat([['App/Scenes/Main/Mypage/MypageViewController.swift','class MypageViewController']])))
  assert.deepEqual(tabs.names('screen'),['Benefit','Home','Main','Mypage'])
  const p='ui/src/main/java/com/x/presentation/'
  const android=await split({[p+'home/view/HomeFragment.kt']:'class HomeFragment',[p+'home/viewmodel/HomeViewModel.kt']:'class HomeViewModel',[p+'my/point/PointActivity.kt']:'class PointActivity',[p+'common/BaseActivity.kt']:'class BaseActivity',[p+'rn/NewsActivity.kt']:'class NewsActivity { fun getMainComponentName(): String = "NewsScreen" }','data/src/main/java/com/x/Api.kt':'class Api'})
  assert.deepEqual(android.names('screen'),['News','home','point']);assert.equal(android.unit('home').files.length,2);assert.equal(android.unit('point').group,'my')
})
test('React Native screens come from the screens folder, and its native shell adds none',async()=>{
  const r=await split({'package.json':'{"dependencies":{"react-native":"1"}}','src/registry.ts':"const PAGES=[{name: 'HomeScreen'}]; AppRegistry.registerComponent(name)",'src/screens/HomeScreen/index.tsx':'function HomeScreen','src/screens/HomeScreen/api.ts':'','src/shared/api/client.ts':'','ios/App/RootViewController.swift':'class RootViewController'},
    ['src/screens/HomeScreen/api.ts > src/shared/api/client.ts'])
  assert.deepEqual(r.names('screen'),['Home']);assert.equal(r.unit('Home').entries[0].opens,'HomeScreen');assert.ok(r.names('shared').includes('src/shared/api'))
})
test('the panel reads several projects at once, makes what is missing, and writes nothing in them',async()=>{
  const files={'package.json':'{"dependencies":{"next":"1"}}','pages/cart.tsx':'function CartPage'},handlers:any={}
  for(const name of ['web','shop','none']){await put(join(home,name),files);if(name!=='none')await put(dirname(graphLocation(join(home,name)).file),{'graph.json':JSON.stringify(graphOf(files))})}
  activate({log(){},commands:{register(){}},panels:{handle:(k:string,f:any)=>{handlers[k]=f}},host:{async call(method:string){
    if(method==='workspace.readContext')return {workspaceId:'web'}
    if(method==='workspace.list')return {workspaces:['web','shop','none'].map(id=>({id,name:id,path:join(home,id),branch:null,hostId:'local'}))}
  }}})
  const list=await handlers['features.list']({workspaceId:'web'}),cart=list.units.find((u:any)=>u.name==='/cart')
  assert.equal((await handlers['features.unit']({workspaceId:'web',id:cart.id})).entries[0].id,'pages/cart.tsx:CartPage')
  assert.equal(await handlers['features.unit']({workspaceId:'web',id:'0/../x'}),null)
  await assert.rejects(handlers['features.list']({workspaceId:'none'}),/Scan/)
  const {id}=await handlers['workspaces.merge']({workspaceIds:['web','shop','none']}),merged=await handlers['features.list']({workspaceId:id})
  assert.deepEqual(merged.missing,['none']);assert.equal(merged.units.filter((u:any)=>u.name==='/cart').length,2)
  const detail=await handlers['features.unit']({workspaceId:id,id:merged.units.find((u:any)=>u.name==='/cart').id})
  assert.equal(detail.entries[0].id,'shop::pages/cart.tsx:CartPage');assert.equal(detail.own[0].path,'shop/pages/cart.tsx')
  assert.deepEqual((await readdir(join(home,'web'))).sort(),['package.json','pages'])
})
