import {assert,test} from 'orca/testing'
import {joinSchema,pickDatabase,readSchema,tableComment,withSchema} from './database.mjs'
import {mergeGraphs} from './combine.mjs'

// What `mysql -B -N` prints for the two queries: tab-separated rows.
const columns=['shop\tshop_order\tid\tbigint\tPRI','shop\tshop_order\tuser_id\tint\tMUL','shop\tshop_item\tid\tbigint\tPRI','shop\tshop_item\torder_id\tbigint\tMUL','shop\tshop_cart\tid\tbigint\tPRI',
  'ops\tshop_order\tid\tint\tPRI','ops\tops_log\tid\tint\tPRI','mysql\tuser\tHost\tchar(255)\tPRI'].join('\n')+'\n'
const references='shop\tshop_item\torder_id\tshop\tshop_order\tid\n'
const schema=readSchema(columns,references) as any

test('the structure of every database is read from information_schema, leaving out MySQL\'s own',()=>{
  assert.deepEqual(Object.keys(schema.databases),['shop','ops'])
  assert.deepEqual(schema.databases.shop.tables.shop_order,[['id','bigint','PRI'],['user_id','int','MUL']])
  assert.deepEqual(schema.databases.shop.references,[['shop_item','order_id','shop','shop_order','id']])
  assert.deepEqual(Object.keys((readSchema(columns,references,['ops']) as any).databases),['ops'],'only the ones asked for')
})
test('reading another server adds its databases and replaces the ones read again',()=>{
  const later=readSchema('ops\tnew_table\tid\tint\tPRI\nads\tad\tid\tint\tPRI\n','') as any
  const joined=joinSchema(schema,later) as any
  assert.deepEqual(Object.keys(joined.databases).sort(),['ads','ops','shop']);assert.deepEqual(Object.keys(joined.databases.ops.tables),['new_table'])
  assert.deepEqual(joinSchema(null,later),later)
})
test('a project is matched to the database holding most of its tables, and a tie matches none',()=>{
  assert.equal(pickDatabase(['shop_order','shop_item'],schema),'shop')
  assert.equal(pickDatabase(['ops_log'],schema),'ops')
  assert.equal(pickDatabase(['shop_order'],schema),null,'both have it')
  assert.equal(pickDatabase(['nothing'],schema),null)
})
const table=(name:string)=>({id:'table:'+name,label:name,file_type:'table',source_file:'m.py',_origin:'table'})
test('tables take their database, and foreign keys link the tables the code uses',()=>{
  const backend={nodes:[{id:'endpoint:GET /x',label:'GET /x',_origin:'backend'},table('shop_order'),table('shop_item'),table('shop_cart'),table('ops_log'),table('gone')],links:[],calls:[],tasks:{}}
  const done=withSchema(backend,schema) as any
  assert.deepEqual(done.nodes.map((n:any)=>n.database??null),[null,'shop','shop','shop','ops',null],'a table the matched database lacks takes the one database that has it')
  assert.deepEqual(done.links.map((l:any)=>[l.source,l.relation,l.target]),[['table:shop_item','references','table:shop_order']])
  assert.equal(done.links[0].context,'order_id → id')
  assert.equal(withSchema(backend,null),backend)
})
test('a table\'s comment is its columns',()=>{
  assert.equal(tableComment('shop_order','shop',schema),'DB shop · 컬럼 2개\nid bigint (PK)\nuser_id int')
  assert.equal(tableComment('shop_order',null,schema),'DB shop · 컬럼 2개\nid bigint (PK)\nuser_id int\n\nDB ops · 컬럼 1개\nid int (PK)','unknown database: each one that has it')
  assert.equal(tableComment('nothing',null,schema),null)
})
test('merged projects share a table only within one database',()=>{
  const part=(name:string,database:string)=>({name,root:'/'+name,raw:{nodes:[{id:'m',label:'m',source_file:'m.py',community:0}],links:[]},
    backend:{nodes:[{...table('shop_order'),community:0,database}],links:[{source:'m',target:'table:shop_order',relation:'stored_in'}],calls:[],tasks:{}}})
  const ids=mergeGraphs([part('a','shop'),part('b','shop'),part('c','ops')]).raw.nodes.map((n:any)=>n.id)
  assert.deepEqual(ids,['a::m','table:shop.shop_order','b::m','c::m','table:ops.shop_order'])
})

test('a table card lists its columns, its key and where its foreign keys point',async()=>{
  const {tableColumns}:any=await import('./database.mjs')
  const schema={version:1,databases:{shop:{tables:{order:[['id','bigint','PRI'],['user_id','bigint','MUL']],user:[['id','bigint','PRI']]},references:[['order','user_id','shop','user','id'],['order','id','ops','log','order_id']]}}}
  assert.deepEqual(tableColumns('order','shop',schema),{database:'shop',count:2,list:[{name:'id',type:'bigint',pk:true,ref:'ops.log.order_id'},{name:'user_id',type:'bigint',pk:false,ref:'user.id'}]})
  assert.equal(tableColumns('order',null,schema).database,'shop','the first database that has it')
  assert.equal(tableColumns('nope','shop',schema),null)
})
