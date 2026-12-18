import {assert,test} from 'orca/testing'
import {mkdtemp,readdir,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {withLock} from './lock.mjs'

const folder=async()=>mkdtemp(join(tmpdir(),'graph-studio-lock-'))
const later=(ms:number)=>new Promise(done=>setTimeout(done,ms))
test('two holders of one lock run one after the other',async()=>{
  const dir=await folder(),file=join(dir,'scan.lock'),order:string[]=[]
  try{
    const run=(name:string)=>withLock(file,async()=>{order.push(name+'-start');await later(60);order.push(name+'-end')},{pollMs:10})
    await Promise.all([run('a'),later(5).then(()=>run('b'))])
    assert.deepEqual(order,['a-start','a-end','b-start','b-end'])
  }finally{await rm(dir,{recursive:true})}
})
test('a lock left by a process that is gone is taken over',async()=>{
  const dir=await folder(),file=join(dir,'scan.lock')
  try{
    await writeFile(file,JSON.stringify({pid:2147483646,at:Date.now()}))
    assert.equal(await withLock(file,async()=>'ran',{pollMs:10}),'ran')
    await writeFile(file,JSON.stringify({pid:process.pid,at:0}))
    assert.equal(await withLock(file,async()=>'old',{pollMs:10,staleMs:1000}),'old')
  }finally{await rm(dir,{recursive:true})}
})
test('the lock is gone afterwards, also after a failure',async()=>{
  const dir=await folder(),file=join(dir,'scan.lock')
  try{
    await withLock(file,async()=>1)
    await assert.rejects(withLock(file,async()=>{throw Error('boom')}),/boom/)
    assert.deepEqual(await readdir(dir),[])
  }finally{await rm(dir,{recursive:true})}
})
