import {assert,test} from 'orca/testing'
import {mkdtemp,readdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {listSaved,readSaved,removeSaved,writeSaved} from './saved.mjs'

async function within(fn:(dir:string)=>Promise<void>){
  const dir=await mkdtemp(join(tmpdir(),'graph-studio-saved-'))
  try{await fn(join(dir,'saved'))}finally{await rm(dir,{recursive:true})}
}
const entry=(id:string,name:string,updatedAt:number)=>({id,name,memo:'why',createdAt:1,updatedAt,project:'/p',lens:'flow',view:{lens:'flow'},commit:null})
test('saved views are listed newest first, with their text kept beside them',()=>within(async dir=>{
  assert.deepEqual(await listSaved(dir),[])
  await writeSaved(dir,entry('aaaaaaaa-1','first',10),'# first')
  await writeSaved(dir,entry('bbbbbbbb-2','second',20),'# second')
  assert.deepEqual((await listSaved(dir)).map((e:any)=>e.name),['second','first'])
  const read=await readSaved(dir,'aaaaaaaa-1')
  assert.equal(read.entry.memo,'why');assert.equal(read.markdown,'# first')
}))
test('saving again under the same id replaces it, and removing takes both files',()=>within(async dir=>{
  await writeSaved(dir,entry('aaaaaaaa-1','first',10),'# one')
  await writeSaved(dir,{...entry('aaaaaaaa-1','renamed',30)},'# two')
  assert.deepEqual((await listSaved(dir)).map((e:any)=>e.name),['renamed'])
  assert.equal((await readSaved(dir,'aaaaaaaa-1')).markdown,'# two')
  assert.equal(await removeSaved(dir,'aaaaaaaa-1'),true)
  assert.deepEqual(await readdir(dir),[])
}))
test('an id is never a path',()=>within(async dir=>{
  await assert.rejects(writeSaved(dir,entry('../x','bad',1),''))
  assert.equal(await readSaved(dir,'../x'),null)
  assert.equal(await removeSaved(dir,'../../etc'),false)
}))
