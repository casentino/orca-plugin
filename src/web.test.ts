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
test('a base belongs to the app that names it, and a base that misses falls back to the short address',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'web-'))
  for(const dir of ['apps/global-web/src','apps/event-admin/src','apps/shop/src'])await mkdir(path.join(root,dir),{recursive:true})
  for(const dir of ['','apps/global-web','apps/event-admin','apps/shop'])await writeFile(path.join(root,dir,'package.json'),'{}\n')
  await writeFile(path.join(root,'apps/global-web/src/tiktok.ts'),"const base = 'https://open-api.tiktok.com/v2';\n")
  await writeFile(path.join(root,'apps/event-admin/src/winners.ts'),"export const fetchWinners = (id) => axios.get(`${API}/advertisements/events/${id}/winners/delivery`);\n")
  await writeFile(path.join(root,'apps/shop/src/config.ts'),"const outside = 'https://maps.example.com/v3';\n")
  await writeFile(path.join(root,'apps/shop/src/orders.ts'),"export const fetchOrders = () => axios.get(`${API}/orders/mine`);\n")
  const n=(id:string,label:string,file:string,line=1)=>({id,label,source_file:file,source_location:'L'+line})
  const raw={nodes:[n('tiktok','tiktok.ts','apps/global-web/src/tiktok.ts'),n('w','fetchWinners()','apps/event-admin/src/winners.ts'),n('c','config.ts','apps/shop/src/config.ts'),n('o','fetchOrders()','apps/shop/src/orders.ts')],links:[]}
  const calls=await webCalls(root,raw)
  assert.deepEqual(calls.map((c:any)=>[c.source,c.path,c.partial]),[['w','/advertisements/events/{}/winners/delivery',true],['o','/v3/orders/mine',false]],'another app\'s base is not this app\'s')
  const end=(label:string)=>({id:'endpoint:'+label,label,source_file:'views.py',_origin:'backend'}),nodes=[end('GET /advertisements/events/{pk}/winners/delivery/'),end('GET /api/orders/mine')]
  const api={name:'api',root:'/a',labels:{},raw:{nodes:[n('v','V','views.py')],links:[]},backend:{nodes,links:nodes.map(e=>({source:e.id,target:'v',relation:'routes_to'})),calls:[],tasks:{}}}
  const g=mergeGraphs([{name:'web',root,raw,labels:{},backend:null,calls},api]).raw.links.filter((l:any)=>l.relation==='calls_api')
  assert.deepEqual(g.map((l:any)=>`${l.source} > ${l.target}`),['web::w > api::endpoint:GET /advertisements/events/{pk}/winners/delivery/','web::o > api::endpoint:GET /api/orders/mine'])
})
test('makeEntry endpoints take the method from the flow they are in',()=>{
  assert.deepEqual(short("const postGenerateDownloadInfo = flow(\n  liftPromiseReturn(makeEntry.ENDPOINT_AND_BODY('/file-storage/generate-download-info', (p) => JSON.stringify(p))),\n  POST,\n  fetchADAdminAPI,\n);"),['POST /file-storage/generate-download-info postGenerateDownloadInfo'])
  assert.deepEqual(short("export const getCoupons = flow(\n  liftPromiseReturn(makeEntry.ENDPOINT_PARAM((p: Params) => `/coupons?${toQueryString(p)}`)),\n  GET,\n  fetchADAdminAPI,\n);"),['GET /coupons getCoupons'])
  assert.deepEqual(short("export const getMe = flow(makeEntry.ENDPOINT_ONLY('/me'), fetchADAdminAPI);"),['GET /me getMe'],'no method in the flow: the name says it')
  assert.deepEqual(short("export const putItem = flow(makeEntry.ENDPOINT_PARAM_AND_BODY(({ id }) => `/items/${id}`, (b) => b), PUT, fetchADAdminAPI);"),['PUT /items/{} putItem'])
})
test('a download button\'s endpoint prop is a call, with or without its leading slash',()=>{
  assert.deepEqual(short("export function Detail({ watchedId }) {\n  return <FileDownloadButton endpoint={`calculate/curator-settlements/${watchedId}/excel-export`} method=\"get\" isRemoveTrailingSlash />;\n}"),['GET /calculate/curator-settlements/{}/excel-export Detail'])
  assert.deepEqual(short("export function List() {\n  return (\n    <FileDownloadButton endpoint={`/calculate/curator-settlements/excel-export?${toQueryString({ a })}`} />\n  );\n}"),['GET /calculate/curator-settlements/excel-export List'])
  assert.deepEqual(short("export function Point() { return <FileDownloadButton endpoint=\"/calculates/point-stat/detail/export\" ext=\"xlsx\" method=\"post\" />; }"),['POST /calculates/point-stat/detail/export Point'])
  assert.deepEqual(short("export function Nav() { return <Link to=\"/calculates\" /> }"),[],'a route is not a call')
})
test('makeEndpoint takes its address from the list it is given, and the method from the flow that uses the entry',()=>{
  const text="const QueryKey = ['shipping-management-list/address-csv'];\nconst entry = makeEntry.ENDPOINT_PARAM((params) => makeEndpoint(QueryKey, params));\nconst query = flow(liftPromiseReturn(entry), GET, fetchADAdminAPI, withSchema(csvResponseSchema));\nexport const useLazyGetCsv = pipe({ entry, query }, makeQuery, withLazy);\n"
  assert.deepEqual(callsIn(text).map((c:any)=>[c.method,c.path,c.line]),[['GET','/shipping-management-list/address-csv',2]])
  assert.deepEqual(short("const entry = makeEntry.ENDPOINT_AND_BODY(makeEndpoint(['items/save']), (b) => b);\nconst query = flow(liftPromiseReturn(entry), POST, fetchADAdminAPI);"),['POST /items/save entry'])
  assert.deepEqual(short("const QueryKey = ['not/a/call'];\nconst x = makeEndpoint(QueryKey);"),[],'makeEndpoint alone is not a call')
})
test('a call made by a value with no symbol of its own belongs to the exported symbols built from it',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'web-'));await mkdir(path.join(root,'src'))
  await writeFile(path.join(root,'src/csv.ts'),"const QueryKey = ['csv'];\nconst entry = makeEntry.ENDPOINT_PARAM((p) => makeEndpoint(QueryKey, p));\nconst query = flow(liftPromiseReturn(entry), GET, fetchADAdminAPI);\nexport const useCsv = pipe({ entry, query }, makeQuery);\nexport const useOther = () => 1;\n")
  const n=(id:string,label:string,file:string,line=1)=>({id,label,source_file:file,source_location:'L'+line})
  const calls=await webCalls(root,{nodes:[n('file','csv.ts','src/csv.ts'),n('hook','useCsv()','src/csv.ts',4),n('other','useOther()','src/csv.ts',5)],links:[]})
  assert.deepEqual(calls.map((c:any)=>[c.source,c.method,c.path]),[['hook','GET','/csv']])
})
test('an entry that is a symbol of its own still gives its call to the hook built from it',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'web-'));await mkdir(path.join(root,'src'))
  await writeFile(path.join(root,'src/csv.ts'),"const entry = makeEntry.ENDPOINT_ONLY('/csv');\nconst query = flow(liftPromiseReturn(entry), GET, fetchADAdminAPI);\nexport const useCsv = pipe({ entry, query }, makeQuery);\nexport function load() { return api.get('/other'); }\nexport const useLoad = () => load();\n")
  const n=(id:string,label:string,file:string,line=1)=>({id,label,source_file:file,source_location:'L'+line})
  const calls=await webCalls(root,{nodes:[n('entry','entry','src/csv.ts'),n('hook','useCsv()','src/csv.ts',3),n('load','load()','src/csv.ts',4),n('useLoad','useLoad()','src/csv.ts',5)],links:[]})
  assert.deepEqual(calls.map((c:any)=>[c.source,c.path]),[['entry','/csv'],['hook','/csv'],['load','/other']],'a plain function keeps its call to itself')
})
test('a createAPI chain is a call, with the method of its setMethod or GET',()=>{
  assert.deepEqual(short("export const postLogin = createAPI()\n  .setBodyParamsType<B>()\n  .setEndpoint('/operation_user/user/sign_in')\n  .setMethod('POST')\n  .generate();"),['POST /operation_user/user/sign_in postLogin'])
  assert.deepEqual(short("export const getCouponDash = createAPI<P>()\n  .setEndpoint(({ couponId }) => `coupon/${couponId}/dash`)\n  .generate();"),['GET /coupon/{}/dash getCouponDash'],'no setMethod: axios asks with GET')
  assert.deepEqual(short("export const putBlock = createAPI()\n  .setMethod('PUT')\n  .setEndpoint(\n    (params) => `/home-blocks/${params.id}`,\n  )\n  .generate();\nexport const getBlocks = createAPI().setEndpoint(() => 'home-blocks').generate();"),['PUT /home-blocks/{} putBlock','GET /home-blocks getBlocks'],'one chain\'s method stays with it')
  assert.deepEqual(short("const download = createAPI().setEndpoint(endpoint).setMethod(method).generate();"),[],'an address only a variable holds is left out')
})
test('a query filled in at the end of an address is not a part of its path',()=>{
  assert.deepEqual(short("export function List() {\n  return <FileDownloadButton endpoint={`/calculates_detail_export/${getDecamelizedQueryString({ offset })}`} method=\"get\" />;\n}"),['GET /calculates_detail_export/ List'])
  assert.deepEqual(short("export function One({ id }) { return <FileDownloadButton endpoint={`/calculates/${id}`} /> }"),['GET /calculates/{} One'],'a value is still a part')
})
test('a createAPI call leads to the server address it names, past the file it is in and a final slash',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'web-'));await mkdir(path.join(root,'src'))
  await writeFile(path.join(root,'src/postLogin.api.ts'),"import createAPI from '~/utils/createAPI';\nexport const postLogin = createAPI()\n  .setEndpoint('/operation_user/user/sign_in')\n  .setMethod('POST')\n  .generate();\n")
  const n=(id:string,label:string,file:string,line=1)=>({id,label,source_file:file,source_location:'L'+line})
  const raw={nodes:[n('file','postLogin.api.ts','src/postLogin.api.ts')],links:[]},calls=await webCalls(root,raw)
  assert.deepEqual(calls.map((c:any)=>[c.source,c.method,c.path]),[['file','POST','/operation_user/user/sign_in']],'no symbol for the constant: the file makes the call')
  const end=(label:string)=>({id:'endpoint:'+label,label,source_file:'views.py',_origin:'backend'}),nodes=[end('POST /operation_user/user/sign_in/')]
  const api={name:'api',root:'/a',labels:{},raw:{nodes:[n('v','V','views.py')],links:[]},backend:{nodes,links:nodes.map(e=>({source:e.id,target:'v',relation:'routes_to'})),calls:[],tasks:{}}}
  const g=mergeGraphs([{name:'web',root,raw,labels:{},backend:null,calls},api]).raw.links.filter((l:any)=>l.relation==='calls_api')
  assert.deepEqual(g.map((l:any)=>`${l.source} > ${l.target}`),['web::file > api::endpoint:POST /operation_user/user/sign_in/'])
})
test('an address kept in a table by key reaches the server from the code that asks for it by that key',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'web-'));await mkdir(path.join(root,'src/pages'),{recursive:true})
  await writeFile(path.join(root,'src/enums.ts'),"export enum API_NAME { ORDERS = 'orders', PAY_STATUS = 'pay-status', POINTS = 'points', QUEUE = 'pay-queue' }\n")
  await writeFile(path.join(root,'src/api-client.ts'),[
    "const serviceAPIBaseURL = `${API_HOST}/${API_VERSION}/service`;",
    "const axiosInstance = axios.create({ baseURL: serviceAPIBaseURL });",
    "const API_URLS: Record<API_NAME, (p: any) => AxiosRequestConfig> = {",
    "  [API_NAME.PAY_STATUS]: ({ orderCode }): AxiosRequestConfig => ({",
    "    url: `/${API_NAME.ORDERS}/${orderCode}/${API_NAME.PAY_STATUS}`,",
    "  }),",
    "  [API_NAME.POINTS]: ({ body }) => ({ url: `/points`, method: 'POST', baseURL: mainAPIBaseURL, data: body }),",
    "  [API_NAME.QUEUE]: () => ({ timeout: 10 }),",
    "};",
    "export function generateRequestConfig<T>(apiName: API_NAME, param?: T) { return API_URLS[apiName](param); }",''].join('\n'))
  await writeFile(path.join(root,'src/pages/PayPage.tsx'),[
    "export function PayPage() {",
    "  async function checkPay(orderCode) {",
    "    const config = generateRequestConfig(API_NAME.PAY_STATUS, { orderCode });",
    "    await check(config);",
    "  }",
    "  const save = (body) => apiClient(generateRequestConfig<Body>(API_NAME.POINTS, { body }));",
    "  const key = useQuery([API_NAME.PAY_STATUS]); invalidate(API_NAME.POINTS); generateRequestConfig(API_NAME.QUEUE);",
    "}",''].join('\n'))
  const n=(id:string,label:string,file:string,line=1)=>({id,label,source_file:file,source_location:'L'+line})
  const raw={nodes:[n('e','enums.ts','src/enums.ts'),n('t','api-client.ts','src/api-client.ts'),n('g','generateRequestConfig()','src/api-client.ts',10),n('page','PayPage()','src/pages/PayPage.tsx'),n('check','checkPay()','src/pages/PayPage.tsx',2),n('save','save()','src/pages/PayPage.tsx',6)],links:[]}
  const calls=await webCalls(root,raw)
  assert.deepEqual(calls.map((c:any)=>[c.source,c.method,c.path,c.source_location]),[['check','GET','/orders/{}/pay-status','L3'],['save','POST','/points','L6']],
    'the enum is spelled out in the address; a key passed anywhere else, or one with no address, is no call')
  const end=(label:string)=>({id:'endpoint:'+label,label,source_file:'views.py',_origin:'backend'}),nodes=[end('GET /v1/service/orders/{order_code}/pay-status/'),end('POST /v1/points/')]
  const api={name:'api',root:'/a',labels:{},raw:{nodes:[n('v','V','views.py')],links:[]},backend:{nodes,links:nodes.map(e=>({source:e.id,target:'v',relation:'routes_to'})),calls:[],tasks:{}}}
  const g=mergeGraphs([{name:'web',root,raw,labels:{},backend:null,calls},api]).raw.links.filter((l:any)=>l.relation==='calls_api')
  assert.deepEqual(g.map((l:any)=>`${l.source} > ${l.target}`).sort(),['web::check > api::endpoint:GET /v1/service/orders/{order_code}/pay-status/','web::save > api::endpoint:POST /v1/points/'],'the end of the address finds the server, whatever base is put before it')
})
test('string enums and objects of strings are read as names; an object of anything else is not',async()=>{
  const {enumsIn}:any=await import('./web.mjs')
  const names=enumsIn("export enum A { X = 'x', Y = \"y\" }\nexport const enum B { Z = `z` }\nexport const C = { P: 'p', 'q-r': 'q' } as const;\nconst D = { a: 1, b: 'b' };\n")
  assert.deepEqual([...names].sort(),[['A.X','x'],['A.Y','y'],['B.Z','z'],['C.P','p'],['C.q-r','q']])
})
test('a keyed table is found past a type that holds braces and arrows, and an enum past comments with commas in them',async()=>{
  const {enumsIn,keyedIn}:any=await import('./web.mjs')
  const names=enumsIn(["export enum API_NAME {","  ORDERS = 'orders',","","  /**","   * 주문 결제 확인, 상태 조회","   */","  PAY_STATUS = 'pay-status', // 결제, 상태","  /* 대기열 */ PAY_QUEUE = 'pay-queue',","  LINK = 'https://a.b/c',","}",''].join('\n'))
  assert.deepEqual([...names].sort(),[['API_NAME.LINK','https://a.b/c'],['API_NAME.ORDERS','orders'],['API_NAME.PAY_QUEUE','pay-queue'],['API_NAME.PAY_STATUS','pay-status']])
  const text=[
    "export const parse = (config) => { const parsedConfig: AxiosRequestConfig = { ...config }; return parsedConfig; };",
    "const API_URLS: { [val: string]: (...param: any) => AxiosRequestConfig } = {",
    "  [API_NAME.PAY_QUEUE]: ({ orderCode }: Req): AxiosRequestConfig => ({ url: `/${API_NAME.ORDERS}/${orderCode}/${API_NAME.PAY_QUEUE}`, method: 'POST' }),",
    "  [API_NAME.PAY_STATUS]: ({ orderCode }: Req): AxiosRequestConfig => ({ url: `/${API_NAME.ORDERS}/${orderCode}/${API_NAME.PAY_STATUS}` }),",
    "};",
    "export function generateRequestConfig<T>(apiName: API_NAME, param?: T) { return API_URLS[apiName](param); }",''].join('\n')
  const {addresses,readers}=keyedIn(text,names)
  assert.deepEqual([...readers].sort(),['API_URLS','generateRequestConfig'],'the object the entries are in, not one declared before it')
  assert.deepEqual(Object.fromEntries(addresses),{'API_NAME.PAY_QUEUE':{path:'/orders/{}/pay-queue',method:'POST'},'API_NAME.PAY_STATUS':{path:'/orders/{}/pay-status',method:'GET'}})
})
