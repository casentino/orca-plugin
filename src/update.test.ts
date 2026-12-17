import {assert,test} from 'orca/testing'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {PLUGIN,createUpdater,updateOnce} from './update.mjs'

const plugin=(commit:string,version='1.0.0',extra={})=>({pluginKey:PLUGIN,version,isDev:false,source:{kind:'git',resolvedCommit:commit},...extra})
// Answers `plugin list` with each of `lists` in turn and `plugin update` with `update`.
const orca=(lists:any[],update:any={ok:true,result:{}})=>{const asked:string[]=[];return Object.assign(async(...args:string[])=>{asked.push(args[1]);return args[1]==='list'?{ok:true,result:{plugins:[lists.length>1?lists.shift():lists[0]]}}:update},{asked})}
const HOUR=3_600_000
async function withFolder(run:(folder:string)=>Promise<void>){const folder=await mkdtemp(join(tmpdir(),'graph-update-'));try{await run(folder)}finally{await rm(folder,{recursive:true})}}

test('an update is told apart from no update',async()=>{
  assert.equal((await updateOnce(orca([plugin('a'),plugin('b','1.1.0')]))).version,'1.1.0')
  assert.equal((await updateOnce(orca([plugin('a'),plugin('b')]))).status,'updated')
  assert.equal((await updateOnce(orca([plugin('a')]))).status,'current')
})
test('folders under development are never updated',async()=>{
  for(const p of [plugin('a','1.0.0',{isDev:true}),plugin('a','1.0.0',{source:{kind:'local'}})]){const ask=orca([p]);assert.equal((await updateOnce(ask)).status,'skipped');assert.deepEqual(ask.asked,['list'])}
})
test('a wait for approval, a pin and a failure are reported, never approved',async()=>{
  const ask=orca([plugin('a')],{ok:false,error:{code:'approval_required',message:'needs approval'}})
  assert.equal((await updateOnce(ask)).status,'approval');assert.deepEqual(ask.asked,['list','update'])
  assert.equal((await updateOnce(orca([plugin('a')],{ok:true,result:{status:'pinned'}}))).status,'pinned')
  assert.equal((await updateOnce(orca([plugin('a')],{ok:false,error:{code:'git_auth_failed',message:'no'}}))).code,'git_auth_failed')
  assert.equal((await updateOnce(async()=>{throw Error('no orca')})).message,'no orca')
})
test('it checks once an hour, not while work runs, and not when turned off',()=>withFolder(async folder=>{
  let time=10*HOUR,busy=false,starts=0
  const updater=createUpdater({folder,version:'1.0.0',busy:()=>busy,start:()=>{starts+=1},now:()=>time})
  assert.equal(await updater.check(),true);assert.equal(await updater.check(),false)
  time+=HOUR;busy=true;assert.equal(await updater.check(),false)
  busy=false;assert.equal(await updater.check(),true)
  time+=HOUR;await updater.setAuto(false);assert.equal(await updater.check(),false);assert.equal(await updater.check(true),true)
  assert.equal((await updater.state()).auto,false);assert.equal(starts,3)
}))
test('the state follows the last check, and an approval is settled once the new version runs',()=>withFolder(async folder=>{
  const now=()=>10*HOUR,make=(version:string)=>createUpdater({folder,version,start:()=>{},now})
  await make('1.0.0').check();assert.equal((await make('1.0.0').state()).checking,true)
  await writeFile(join(folder,'update-result.json'),JSON.stringify({status:'approval',at:now(),by:'1.0.0'}))
  assert.equal((await make('1.0.0').state()).checking,false);assert.equal((await make('1.0.0').state()).status,'approval')
  assert.equal((await make('2.0.0').state()).status,null)
  assert.equal(JSON.parse(await readFile(join(folder,'update.json'),'utf8')).checkedAt,now())
}))
