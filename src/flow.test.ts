import {assert,test} from 'orca/testing'
import {createEngine} from './engine.mjs'

const n=(id:string,label:string,source_file:string,line=1)=>({id,label,community:0,source_file,source_location:'L'+line,file_type:'code'})
const calls=(source:string,target:string,line:number,relation='calls')=>({source,target,relation,source_location:'L'+line})
const shop=()=>createEngine({nodes:[
  n('endpoint:GET /v1/orders','GET /v1/orders','orders/urls.py'),n('endpoint:GET /orders','GET /orders','orders/urls.py'),
  n('view','OrderView','orders/views.py'),n('get','.get()','orders/views.py',5),n('post','.post()','orders/views.py',20),
  n('service','load_orders()','orders/services.py'),n('price','price_of()','orders/services.py',30),n('order','Order','orders/models.py'),
  n('user','current_user()','core/auth.py'),n('test','test_orders()','orders/tests/test_orders.py')],
links:[calls('view','get',5,'method'),calls('view','post',20,'method'),
  calls('endpoint:GET /v1/orders','get',3,'routes_to'),calls('endpoint:GET /orders','get',3,'routes_to'),
  calls('get','price',9),calls('get','service',7),calls('get','user',6),calls('service','order',12,'queries'),calls('service','price',14),calls('price','service',31),
  calls('get','order',8,'references'),calls('test','service',4)]}) as any
const names=(step:any)=>step.children.map((c:any)=>c.label)

test('a flow lists what runs in the order it is written, with helpers set apart',()=>{
  const {root,total,cut}=shop().flow({nodeId:'endpoint:GET /v1/orders'})
  const [get]=root.children
  assert.equal(get.owner,'OrderView');assert.equal(get.relation,'routes_to')
  assert.deepEqual(names(get),['load_orders()','price_of()']);assert.deepEqual(get.helpers.map((h:any)=>h.label),['current_user()'])
  assert.deepEqual(names(get.children[0]),['Order','price_of()']);assert.equal(get.children[0].at.line,7)
  assert.equal(total,6);assert.equal(cut,false)
})
test('code that comes up again is spelled out once',()=>{
  const [get]=shop().flow({nodeId:'endpoint:GET /v1/orders'}).root.children,[service,price]=get.children
  assert.equal(price.again,false);assert.deepEqual(names(price),['load_orders()']);assert.equal(price.children[0].again,true)
  assert.equal(service.children[1].again,true);assert.deepEqual(service.children[1].children,[])
})
test('a class starts from the methods called from outside',()=>assert.deepEqual(names(shop().flow({nodeId:'view'}).root),['.get()','.post()']))
test('upwards it reaches the addresses, without tests or a second mount',()=>{
  const {root}=shop().flow({nodeId:'order',up:true}),[service]=root.children
  assert.equal(service.label,'load_orders()')
  const all:string[]=[];const walk=(s:any)=>{all.push(s.label);s.children.forEach(walk)};walk(root)
  assert.equal(all.includes('GET /v1/orders'),true);assert.equal(all.includes('GET /orders'),false);assert.equal(all.includes('test_orders()'),false)
})
test('an unknown start has no flow',()=>assert.equal(shop().flow({nodeId:'gone'}),null))
test('a model leads to the table it is stored in, shown as a table even in shared code, and a table back to every model in it',()=>{
  const e=createEngine({nodes:[n('get','get()','orders/views.py'),n('order','Order','core/models.py'),n('copy','OrderCopy','ops/models.py'),
    {...n('table:shop_order','shop_order','core/models.py',4),file_type:'table',_origin:'table'}],
  links:[calls('get','order',3,'queries'),calls('order','table:shop_order',4,'stored_in'),calls('copy','table:shop_order',2,'stored_in')]}) as any
  const [order]=e.flow({nodeId:'get'}).root.children,[table]=order.children
  assert.equal(order.label,'Order');assert.equal(table.label,'shop_order');assert.equal(table.layer,'DB 테이블');assert.equal(table.relation,'stored_in')
  assert.deepEqual(e.flow({nodeId:'table:shop_order',up:true}).root.children.map((c:any)=>c.label).sort(),['Order','OrderCopy'])
})
