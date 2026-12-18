import {assert,test} from 'orca/testing'
import {createEngine} from './engine.mjs'
import {createFeatures} from './features.mjs'

const n=(id:string,label:string,source_file:string,line=1)=>({id,label,community:0,source_file,source_location:'L'+line,file_type:'code'})
const link=(source:string,target:string,line:number,relation='calls',extra={})=>({source,target,relation,source_location:'L'+line,...extra})
const graph=()=>({nodes:[n('url','GET /orders','users/urls.py'),n('view','OrderView','orders/views.py'),n('get','.get()','orders/views.py',5),n('load','load_orders()','orders/services.py'),
  n('name','name_of()','users/services.py',3),n('user','User','users/models.py'),n('log','log()','core/log.py'),n('test','test_names()','orders/tests/test_a.py')],
links:[link('view','get',5,'method'),link('get','name',7),link('load','name',12,'calls',{confidence:'INFERRED'}),link('load','user',14,'queries'),link('get','load',8),link('get','log',9),
  link('get','user',1,'imports'),link('url','get',2,'routes_to'),link('test','name',4),link('name','load',6)]})
const unit=(id:string,files:number[],kind='domain')=>({id,area:'a',name:id,kind,group:'',files,entries:[],tests:[]})
const features=()=>({areas:[{id:'a',name:'shop',kind:'django',folder:''}],links:[],files:['orders/views.py','orders/services.py','users/urls.py','users/services.py','users/models.py','core/log.py','orders/tests/test_a.py'].map(f=>[f,1]),
  units:[unit('orders',[0,1,6]),unit('users',[2,3,4]),unit('core',[5],'shared')]})
const calls=(id:string)=>(createFeatures([{name:'shop',features:features()}],false) as any).calls(id,(createEngine(graph()) as any).callsOf)

test('a domain shows which others it calls, by the function called, without imports, addresses or tests',()=>{
  const {uses,usedBy}=calls('0/orders'),[users]=uses.units
  assert.deepEqual([uses.units.length,users.name,users.count,users.guessed],[1,'users',3,1])
  assert.deepEqual(users.targets.map((t:any)=>[t.label,t.count]),[['name_of()',2],['User',1]])
  assert.deepEqual(users.targets[0].callers.map((c:any)=>[c.owner,c.label,c.at.file,c.at.line,c.inferred]),[['OrderView','.get()','orders/views.py',7,false],[null,'load_orders()','orders/services.py',12,true]])
  assert.deepEqual(uses.shared.map((u:any)=>u.name),['core'])
  assert.deepEqual(usedBy.units.map((u:any)=>[u.name,u.count,u.targets[0].label]),[['users',1,'load_orders()']])
})
test('both ends tell the same story, and an unknown unit has none',()=>{
  assert.equal(calls('0/users').usedBy.units[0].count,3);assert.equal(calls('0/core').usedBy.units[0].name,'orders');assert.equal(calls('0/gone'),null)
})
test('in a merged view a call can cross projects',()=>{
  const app={nodes:[n('app::screen','Home()','app/Home.tsx'),n('api::get','.get()','api/views.py')],links:[link('app::screen','api::get',9,'calls_api')]}
  const one=(file:string)=>({areas:[{id:'a',name:'x',kind:'rn',folder:''}],links:[],files:[[file,1]],units:[unit('u',[0])]})
  const set:any=createFeatures([{name:'app',features:one('Home.tsx')},{name:'api',features:one('views.py')}],true)
  assert.deepEqual(set.calls('0/u',(createEngine(app) as any).callsOf).uses.units.map((u:any)=>[u.id,u.count]),[['1/u',1]])
})
test('in a merged view a page uses the domain of another project whose address it calls, through shared code too',()=>{
  const g={nodes:[n('app::page','ListPage()','app/pages/list.tsx'),n('app::csv','getAddressCsv()','app/domain/csv.ts'),{...n('api::endpoint:GET /csv','GET /csv','api/views.py'),_callable:false},n('api::view','csv_view()','api/views.py',4)],
    links:[link('app::page','app::csv',3),link('app::csv','api::endpoint:GET /csv',5,'calls_api'),link('api::endpoint:GET /csv','api::view',1,'routes_to')]}
  const front={areas:[{id:'a',name:'web',kind:'web',folder:''}],links:[],files:[['pages/list.tsx',1],['domain/csv.ts',1]],units:[unit('page',[0]),unit('common',[1],'shared')]}
  const back={areas:[{id:'a',name:'api',kind:'django',folder:''}],links:[],files:[['views.py',2]],units:[unit('list',[0])]}
  const set:any=createFeatures([{name:'app',features:front},{name:'api',features:back}],true),engine:any=createEngine(g)
  assert.deepEqual(set.unit('0/page').uses.units,[],'without the graph only the project\'s own links')
  assert.deepEqual(set.unit('0/page',engine.linkedTo).uses.units.map((u:any)=>[u.id,u.count]),[['1/list',1]])
  assert.deepEqual(set.unit('0/page',engine.linkedTo).usedBy.units,[])
  assert.deepEqual(set.unit('1/list',engine.linkedTo).usedBy.units.map((u:any)=>u.id),['0/page'])
  assert.deepEqual(set.unit('1/list',engine.linkedTo).uses.units,[])
})
