import {assert,test} from 'orca/testing'
import {createEngine} from './engine.mjs'

const n=(id:string,label:string,source_file:string,line=1)=>({id,label,community:0,source_file,source_location:'L'+line,file_type:'code'})
const link=(source:string,target:string,relation='calls',extra={})=>({source,target,relation,source_location:'L9',...extra})
const graph=()=>({nodes:[n('endpoint:a','GET /orders','shop/urls.py'),n('endpoint:b','GET /v14/orders','shop/urls.py'),n('viewfile','views.py','orders/views.py'),n('view','OrderView','orders/views.py',3),n('get','.get()','orders/views.py',5),n('build','._build()','orders/views.py',9),
  n('service','OrderService','orders/services.py',2),n('load','.load()','orders/services.py',4),n('save','.save()','orders/services.py',8),n('order','Order','orders/models.py'),n('job','run_job()','jobs/tasks.py'),
  n('log','log()','core/utils/log.py'),n('test','test_get()','orders/tests/test_a.py')],
links:[link('viewfile','view','contains'),link('view','get','method'),link('view','build','method'),link('service','load','method'),link('service','save','method'),link('endpoint:a','get','routes_to'),link('endpoint:b','get','routes_to'),
  link('get','build'),link('build','load'),link('load','order','queries'),link('job','save','calls',{confidence:'INFERRED'}),link('get','log'),link('test','get'),link('viewfile','service','imports')]})
const engine=():any=>createEngine(graph(),{hideTests:true})
const card=(r:any,file:string)=>r.cards.find((c:any)=>c.file===file)
const lines=(r:any)=>r.links.map((l:any)=>`${l.from}>${l.to}`).sort()

test('files are cards, and lines run from method to method; imports, helpers and tests stay out',()=>{
  const r=engine().cards({nodeId:'get',depth:3})
  assert.deepEqual(r.cards.map((c:any)=>c.file),['orders/views.py','orders/services.py','orders/models.py'])
  assert.deepEqual(lines(r),['build>load','load>order']);assert.deepEqual(r.inner,[{from:'get',to:'build'}])
  assert.deepEqual(card(r,'orders/views.py').rows.map((x:any)=>[x.id,x.addresses,x.picked]),[['get',['GET /v14/orders'],true],['build',[],false]])
  assert.equal(card(r,'orders/views.py').id,'viewfile')
})
test('an address starts at the code that answers it',()=>{
  const r=engine().cards({nodeId:'endpoint:a'});assert.equal(r.cards.find((c:any)=>c.focus).file,'orders/views.py');assert.equal(r.depth,3)
})
test('a caller of a class is drawn to the method it calls, and can be left out when only guessed',()=>{
  assert.deepEqual(lines(engine().cards({nodeId:'service',depth:1})),['build>load','job>save','load>order'])
  assert.deepEqual(lines(engine().cards({nodeId:'service',depth:1,includeInferred:false})),['build>load','load>order'])
})
test('what is not drawn is counted on its card and can be opened from there',()=>{
  const near=engine().cards({nodeId:'get',depth:1});assert.deepEqual(card(near,'orders/services.py').further,{down:1})
  const more=engine().cards({nodeId:'get',depth:1,expanded:['down:orders/services.py']})
  assert.ok(card(more,'orders/models.py'));assert.equal(card(more,'orders/services.py').further,null)
})
test('the impact of a change only goes back to callers',()=>{
  assert.deepEqual(engine().cards({mode:'blast',nodeId:'order'}).cards.map((c:any)=>c.file),['orders/models.py','orders/services.py','orders/views.py'])
})
test('folded rows carry all a row needs, so they can be opened',()=>{
  const many={nodes:[n('hub','hub()','a/hub.py'),...Array.from({length:8},(_,i)=>n('f'+i,`f${i}()`,'b/many.py',i+1))],links:Array.from({length:8},(_,i)=>link('hub','f'+i))}
  const c=card((createEngine(many) as any).cards({nodeId:'hub',depth:1}),'b/many.py');assert.equal(c.rows.length,5);assert.equal(c.more.length,3)
  assert.deepEqual(Object.keys(c.more[0]),Object.keys(c.rows[0]));assert.deepEqual(c.more[0].addresses,[])
})
test('a domain shows its own files and the way between two is drawn end to end',()=>{
  const e=engine(),r=e.cards({mode:'community',groups:[{name:'orders',files:new Set(['orders/views.py','orders/services.py','orders/models.py'])}]})
  assert.equal(r.cards.length,3);assert.equal(r.hidden,0);assert.deepEqual(lines(e.cards({mode:'path',nodeId:'get',targetNodeId:'order'})),['build>load','load>order'])
  assert.equal(e.cards({nodeId:'gone'}),null);assert.deepEqual(e.cards({mode:'community',groups:[]}).cards,[])
})
test('hidden tests leave no trace on screen, but an agent still hears which ones reach the code',()=>{
  const e=engine();assert.deepEqual(e.search({query:'test_get'}).hits,[]);assert.ok(!JSON.stringify(e.nodeDetail('get').incoming).includes('test_get'))
  assert.match(e.context({kind:'node',nodeId:'get'}).markdown,/Tests that reach it \(1\)[\s\S]*test_get/)
  const only={nodes:[n('t','test_a()','tests/test_a.py')],links:[]};assert.equal((createEngine(only,{hideTests:true}) as any).summary().stats.nodes,1)
})
test('several domains are drawn together, each card saying whose it is, and several addresses share one drawing',()=>{
  const e=engine(),r=e.cards({mode:'community',groups:[{name:'orders',files:new Set(['orders/views.py','orders/services.py','orders/models.py'])},{name:'jobs',files:new Set(['jobs/tasks.py'])}]})
  assert.equal(card(r,'jobs/tasks.py').group,'jobs');assert.equal(card(r,'orders/services.py').group,'orders');assert.ok(lines(r).includes('job>save'))
  const two=e.cards({nodeIds:['endpoint:a','job','gone'],depth:1});assert.deepEqual(two.cards.filter((c:any)=>c.focus).map((c:any)=>c.file).sort(),['jobs/tasks.py','orders/views.py'])
  assert.deepEqual(lines(two),['build>load','job>save']);assert.equal(e.cards({nodeIds:['gone']}),null)
})
test('a page of one project is drawn through shared code to the code of another that answers its address',()=>{
  const n=(id:string,label:string,file:string,line=1)=>({id,label,source_file:file,source_location:'L'+line,_callable:true}),l=(source:string,target:string,relation='calls',at=2)=>({source,target,relation,source_location:'L'+at,confidence:'EXTRACTED'})
  const e=createEngine({nodes:[n('page','Page()','web/pages/pay.tsx'),n('load','getPay()','web/src/apis/getPay.ts'),{...n('api::endpoint:GET /pay','GET /pay','api/pay/views.py'),_callable:false},n('view','get()','api/pay/views.py'),n('model','Pay','api/pay/models.py')],
    links:[l('page','load'),{...l('load','api::endpoint:GET /pay','calls_api'),confidence:'INFERRED'},l('api::endpoint:GET /pay','view','routes_to'),l('view','model')]})
  const groups=[{name:'pay',files:new Set(['api/pay/views.py','api/pay/models.py'])},{name:'/pay',files:new Set(['web/pages/pay.tsx'])}],r=e.cards({mode:'community',groups})
  assert.deepEqual(r.links.map((x:any)=>`${x.from}>${x.to}`).sort(),['load>view','page>load','view>model'])
  assert.equal(r.cards.find((c:any)=>c.file==='web/src/apis/getPay.ts').group,null)
  assert.deepEqual(e.cards({nodeId:'api::endpoint:GET /pay',depth:3}).links.map((x:any)=>`${x.from}>${x.to}`).sort(),['load>view','page>load','view>model'],'callers are found from the address')
  assert.deepEqual(e.cards({nodeId:'page',depth:3}).links.map((x:any)=>`${x.from}>${x.to}`).sort(),['load>view','page>load','view>model'],'and the answer from the page')
  assert.deepEqual(e.cards({mode:'path',nodeId:'page',targetNodeId:'model'}).links.length,3)
  const unitOf=(f:string)=>f.startsWith('api/')?'pay':f.includes('/pages/')?'/pay':null
  assert.deepEqual(e.linkedTo(['pay'],unitOf),[{unit:'/pay',count:1}]);assert.deepEqual(e.linkedTo(['/pay'],unitOf).map((x:any)=>x.unit),['pay'])
})
test('each table the drawn code uses is a card of its own, past the cards counted, with foreign keys between them',()=>{
  const g=graph()
  g.nodes.push({...n('table:shop_order','shop_order','orders/models.py',3),file_type:'table',database:'shop'} as any,{...n('table:audit','audit_log','orders/services.py',2),file_type:'table'} as any)
  g.nodes.push({...n('table:shop_user','shop_user','orders/models.py',9),file_type:'table',database:'shop'} as any,{...n('table:alone','alone','orders/models.py',12),file_type:'table',database:'shop'} as any)
  g.links.push(link('order','table:shop_order','stored_in'),link('save','table:audit','queries'),link('load','table:shop_order','queries'),link('load','table:shop_user','queries'),
    link('table:shop_order','table:shop_user','references'),link('table:shop_order','table:alone','references'))
  const r=(createEngine(g,{hideTests:true}) as any).cards({nodeId:'service',depth:2})
  const db=card(r,'DB/shop/shop_order')
  assert.equal(db.tables,true);assert.equal(db.layer,'DB 테이블');assert.equal(db.group,null)
  assert.deepEqual(db.rows.map((x:any)=>x.id),['table:shop_order'])
  assert.deepEqual(card(r,'DB/audit_log').rows.map((x:any)=>x.id),['table:audit'],'a table of no known database')
  assert.ok(r.links.some((l:any)=>l.from==='load'&&l.toFile==='DB/shop/shop_order'))
  assert.ok(r.links.some((l:any)=>l.from==='order'&&l.fromFile==='orders/models.py'&&l.toFile==='DB/shop/shop_order'),'the model and its table are drawn apart')
  assert.ok(r.links.some((l:any)=>l.from==='table:shop_order'&&l.to==='table:shop_user'&&l.relation==='references'),'a foreign key between drawn tables')
  assert.equal(card(r,'DB/shop/alone'),undefined,'a table only a foreign key reaches is not drawn')
  // The model file keeps its own card without the table.
  assert.equal(card(r,'orders/models.py').rows.some((x:any)=>x.id.startsWith('table:')),false)
})

test('every table the drawn code uses is drawn, through code left out too, and a domain drawing has them as well',()=>{
  const e:any=createEngine({nodes:[n('view','get()','api/views.py'),n('svc','load()','api/services.py'),n('repo','fetch()','api/repos.py'),n('util','fmt()','api/util.py'),
    {...n('table:t','shop_order','api/models.py'),file_type:'table',database:'shop'} as any,{...n('table:far','far_away','api/models.py'),file_type:'table'} as any],
    links:[link('view','svc'),link('svc','repo'),link('repo','table:t','queries'),link('view','util'),link('util','table:far','queries')]})
  const r=e.cards({mode:'community',groups:[{name:'api',files:new Set(['api/views.py','api/services.py'])}]})
  assert.ok(card(r,'DB/shop/shop_order'),'a domain drawing has its tables')
  const way=r.links.find((l:any)=>l.from==='svc'&&l.to==='table:t')
  assert.equal(way.inferred,true,'through code not drawn: a dashed line')
  assert.ok(r.links.some((l:any)=>l.from==='view'&&l.to==='table:far'))
  const near=e.cards({nodeId:'view',depth:1})
  assert.deepEqual(near.cards.map((c:any)=>c.file).filter((f:string)=>f.startsWith('DB')).sort(),['DB/far_away','DB/shop/shop_order'],'past the depth asked for')
  const direct=e.cards({nodeId:'repo',depth:1}).links.find((l:any)=>l.to==='table:t')
  assert.equal(direct.inferred,false);assert.equal(direct.times,1,'a direct line is not counted twice')
  assert.equal(r.links.filter((l:any)=>l.to==='table:t').length,1,'one line to a table reached through code left out, from the nearest')
})
