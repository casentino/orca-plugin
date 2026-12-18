import {assert,test} from 'orca/testing'
import {mkdtemp,readdir,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {answerApproval,approvalState,beat,latestNavigation,panelSeen,pendingApprovals,postNavigation,requestApproval} from './navigation.mjs'

async function within(fn:(dir:string)=>Promise<void>){
  const dir=await mkdtemp(join(tmpdir(),'graph-studio-state-'))
  try{await fn(dir)}finally{await rm(dir,{recursive:true})}
}
test('the newest screen request is kept whole, each with its own token',()=>within(async dir=>{
  assert.equal(await latestNavigation(dir),null)
  const first=await postNavigation({project:'/a',lens:'flow',nodeId:'n'},dir)
  const second=await postNavigation({project:'/b',lens:'dag'},dir)
  assert.notEqual(first,second)
  const seen=await latestNavigation(dir)
  assert.equal(seen.token,second);assert.equal(seen.project,'/b');assert.equal(seen.lens,'dag');assert.equal(seen.nodeId,undefined)
}))
test('an approval is pending until it is answered either way',()=>within(async dir=>{
  const yes=await requestApproval({what:'Sync',project:'/a',detail:'graphify extract'},dir)
  const no=await requestApproval({what:'Merge',project:'/a + /b',detail:''},dir)
  assert.equal(await approvalState(yes,undefined,dir),'pending')
  assert.deepEqual((await pendingApprovals(undefined,dir)).map((a:any)=>a.what).sort(),['Merge','Sync'])
  assert.equal(await answerApproval(yes,true,dir),true);assert.equal(await answerApproval(no,false,dir),true)
  assert.equal(await approvalState(yes,undefined,dir),'allowed');assert.equal(await approvalState(no,undefined,dir),'denied')
  assert.deepEqual(await pendingApprovals(undefined,dir),[])
}))
test('an approval left for ten minutes expires and is not offered',()=>within(async dir=>{
  const token=await requestApproval({what:'Sync',project:'/a',detail:''},dir)
  const later=Date.now()+600_001
  assert.equal(await approvalState(token,later,dir),'expired')
  assert.deepEqual(await pendingApprovals(later,dir),[])
  assert.equal(await answerApproval(token,true,dir),false)
}))
test('only a token can be answered, never a path',()=>within(async dir=>{
  assert.equal(await answerApproval('../x',true,dir),false)
  assert.equal(await answerApproval('unknown-token',true,dir),false)
}))
test('the panel counts as open for ten seconds after it last checked',()=>within(async dir=>{
  assert.equal(await panelSeen(undefined,dir),false)
  await beat(dir)
  assert.equal(await panelSeen(undefined,dir),true)
  assert.equal(await panelSeen(Date.now()+11_000,dir),false)
}))
test('a file in a format this version does not know is ignored',()=>within(async dir=>{
  await writeFile(join(dir,'navigation.json'),JSON.stringify({v:2,token:'t',project:'/a'}))
  assert.equal(await latestNavigation(dir),null)
}))
