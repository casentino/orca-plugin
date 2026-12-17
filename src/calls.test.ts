import {assert,test} from 'orca/testing'
import {createEngine} from './engine.mjs'
import {createFeatures} from './features.mjs'

const n=(id:string,label:string,source_file:string,line=1)=>({id,label,community:0,source_file,source_location:'L'+line,file_type:'code'})
const link=(source:string,target:string,line:number,relation='calls',extra={})=>({source,target,relation,source_location:'L'+line,...extra})
const graph=()=>({nodes:[n('endpoint:url','GET /orders','users/urls.py'),n('view','OrderView','orders/views.py'),n('get','.get()','orders/views.py',5),n('load','load_orders()','orders/services.py'),
  n('name','name_of()','users/services.py',3),n('user','User','users/models.py'),n('log','log()','core/log.py'),n('test','test_names()','orders/tests/test_a.py')],
links:[link('view','get',5,'method'),link('get','name',7),link('load','name',12,'calls',{confidence:'INFERRED'}),link('load','user',14,'queries'),link('get','load',8),link('get','log',9),
  link('get','user',1,'imports'),link('endpoint:url','get',2,'routes_to'),link('test','name',4),link('name','load',6)]})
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
test('one piece of code shows what calls it and what it calls, through its methods, without tests',()=>{
  const e:any=createEngine(graph()),a=e.around('view')
  assert.deepEqual(a.callers.items.map((i:any)=>[i.label,i.relation,i.through]),[['GET /orders','routes_to','.get()']])
  assert.deepEqual(a.callees.items.map((i:any)=>i.label),['name_of()','load_orders()','log()'])
  assert.deepEqual(e.around('name').callers.items.map((i:any)=>[i.owner,i.label,i.at.line]),[['OrderView','.get()',7],[null,'load_orders()',12]])
  assert.equal(e.around('gone'),null)
})
test('a change is followed back to the addresses it reaches, nearest first, loops and all',()=>{
  const {impact}=(createEngine(graph()) as any).around('user')
  assert.deepEqual(impact.items.map((i:any)=>[i.label,i.hop,i.inferred]),[['load_orders()',1,false],['.get()',2,false],['name_of()',2,false]])
  assert.deepEqual(impact.addresses.map((i:any)=>[i.label,i.hop]),[['GET /orders',3]]);assert.equal(impact.cut,false)
})
test('hidden tests leave no trace on screen, but an agent still hears which ones reach the code',()=>{
  const e:any=createEngine(graph(),{hideTests:true})
  assert.deepEqual(e.search({query:'test_names'}).hits,[]);assert.equal(e.summary().stats.nodes,7)
  assert.ok(!JSON.stringify(e.nodeDetail('name').incoming).includes('test_names'))
  assert.match(e.context({kind:'node',nodeId:'name'}).markdown,/Tests that reach it \(1\)[\s\S]*test_names/)
  const only={nodes:[n('t','test_a()','tests/test_a.py')],links:[]}
  assert.equal((createEngine(only,{hideTests:true}) as any).summary().stats.nodes,1)
})
