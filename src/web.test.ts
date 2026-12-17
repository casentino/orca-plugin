import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
// @ts-ignore
const {callsIn,webCalls}:any=await import('./web.mjs')
// @ts-ignore
const {mergeGraphs}:any=await import('./combine.mjs')
const short=(text:string)=>callsIn(text).map((c:any)=>`${c.method} ${c.path} ${c.names.at(-1)??''}`.trim())

test('an address is read with its method and the code that calls it',()=>{
  assert.deepEqual(short('export const putPolicy = (h) =>\n  flow(\n    makeEntry.PARAM(({id}: P) => `/v14/users/me/policies/${id}`, (b) => JSON.stringify(b)),\n    PUT,\n  );'),['PUT /v14/users/me/policies/{} putPolicy'])
  assert.deepEqual(short("export function useA() {\n  return useQuery({queryFn: async () => { const r = await apiRequest({url: '/users/me', method: 'DELETE'}); return r }});\n}"),['DELETE /users/me r'])
  assert.deepEqual(short("const load = () => client.post<Res>('/orders/', body)"),['POST /orders/ load'])
  assert.deepEqual(short("export const getItem = (id) => fetchMain(`${HOST}/v14/items/${id}/info${q ? `?${q}` : ''}`);"),['GET /v14/items/{}/info getItem'])
  assert.deepEqual(short("export const load = (id) => fetchMain('/v14/items/' + id);"),['null /v14/items/{} load'])
})
test('comments, routes and other paths are not calls',()=>{
  assert.deepEqual(short("// '/v14/old'\n/* `/v14/older` */\nconst r = /['\"]/g; const to = '/settings'; import x from '/v14'; const page = {path: '/home'}"),[])
})
test('a call of one function does not take the method of another',()=>{
  assert.deepEqual(short("function save() { a({url: '/one'}); b({url: '/two', method: 'POST'}) }"),['null /one save','POST /two save'])
})
test('the calls of a front end lead to the server merged with it',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'web-'));await mkdir(path.join(root,'src'))
  await writeFile(path.join(root,'src/config.ts'),"export const base = 'https://api.example.com/v14';\n")
  await writeFile(path.join(root,'src/me.ts'),"export const fetchMe = () => apiRequest({url: '/users/me'});\nexport const fetchOne = (id) => apiRequest({url: `/users/${id}`, method: 'GET'});\n")
  await writeFile(path.join(root,'src/me.test.ts'),"apiRequest({url: '/users/me'})\n")
  const n=(id:string,label:string,file:string,line=1)=>({id,label,source_file:file,source_location:'L'+line}),raw={nodes:[n('base','config.ts','src/config.ts'),n('me','fetchMe()','src/me.ts'),n('one','fetchOne()','src/me.ts',2),n('t','me.test.ts','src/me.test.ts'),n('out','x','../../etc/passwd.ts')],links:[]}
  const calls=await webCalls(root,raw);assert.deepEqual(calls.map((c:any)=>[c.source,c.method,c.path]),[['me',null,'/v14/users/me'],['one','GET','/v14/users/{}']])
  const end=(label:string)=>({id:'endpoint:'+label,label,source_file:'views.py',_origin:'backend'}),nodes=[end('GET /v14/users/me'),end('PUT /v14/users/me'),end('GET /v14/users/{id}')]
  const api={name:'api',root:'/a',labels:{},raw:{nodes:[n('v','V','views.py')],links:[]},backend:{nodes,links:nodes.map(e=>({source:e.id,target:'v',relation:'routes_to'})),calls:[],tasks:{}}}
  const g=mergeGraphs([{name:'web',root,raw,labels:{},backend:null,calls},api]).raw.links.filter((l:any)=>l.relation==='calls_api')
  assert.deepEqual(g.map((l:any)=>`${l.source} > ${l.target}`),['web::me > api::endpoint:GET /v14/users/me','web::one > api::endpoint:GET /v14/users/{id}'],'a word goes to the word, a value to the value')
})
