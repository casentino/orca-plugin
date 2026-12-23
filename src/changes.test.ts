import {assert,test} from 'orca/testing'
import {changeIn,definedName,nodeChange,parseDiff,removedFrom} from './changes.mjs'

const diff=['diff --git a/src/a.ts b/src/a.ts','index 1..2 100644','--- a/src/a.ts','+++ b/src/a.ts','@@ -1,9 +1,9 @@',
  ' export function keep() {','  return 1',' }','-export const width = (a) => a;','+export const width = (a, b) =>','+  a + b;',' ','-function gone() {','-  return 2;','-}','+function fresh() {','+  return 3;','+}'].join('\n')
const now=['export function keep() {','  return 1','}','export const width = (a, b) =>','  a + b;','','function fresh() {','  return 3;','}']

test('a diff is read into files and lines, each with its line in main and now',()=>{
  const [file]=parseDiff(diff)
  assert.equal(file.path,'src/a.ts');assert.equal(file.status,'M')
  assert.deepEqual(file.hunks[0].slice(3,5),[['-',4,4,'export const width = (a) => a;'],['+',null,4,'export const width = (a, b) =>']])
  assert.equal(parseDiff('diff --git a/n.py b/n.py\nnew file mode 100644\n--- /dev/null\n+++ b/n.py\n@@ -0,0 +1 @@\n+x = 1\n')[0].status,'A')
})
test('code is new, changed, rewritten or left alone, and what main lost is found by name',()=>{
  const [file]=parseDiff(diff)
  assert.equal(nodeChange(file,now,{file:'src/a.ts',line:1,label:'keep()'}),null)
  assert.equal(nodeChange(file,now,{file:'src/a.ts',line:7,label:'fresh()'})!.status,'added')
  const width=nodeChange(file,now,{file:'src/a.ts',line:4,label:'width'})!
  assert.equal(width.status,'modified','main had it by that name: rewritten, not added');assert.equal(width.removed,1)
  assert.deepEqual(removedFrom(file,now).map(r=>[r.name,r.line,r.lines]),[['gone',6,['function gone() {','  return 2;','}']]])
  assert.equal(changeIn(file,1,3),null)
  assert.equal(nodeChange(file,now,{file:'src/a.ts',isFile:true})!.added,5,'a file node is the whole file')
})
test('the change of a function is all of it, the lines that stayed too, with the removed ones where they were',()=>{
  const [file]=parseDiff(['diff --git a/b.py b/b.py','--- a/b.py','+++ b/b.py','@@ -3,3 +3,3 @@','     b = 2','-    c = 0','+    c = 3','     d = 4'].join('\n'))
  const now=['def run():','    a = 1','    b = 2','    c = 3','    d = 4','    return a']
  const run=nodeChange(file,now,{file:'b.py',line:1,label:'run()'})!
  assert.deepEqual(run.lines.map((l:any)=>l[0]+l[3]),[' def run():','     a = 1','     b = 2','-    c = 0','+    c = 3','     d = 4','     return a'])
  assert.deepEqual([run.added,run.removed,run.more],[1,1,false])
})
test('definitions are named as Python, JavaScript and TypeScript write them, not as control flow',()=>{
  assert.deepEqual(['async def run(self):','class Views(Base):','export default async function load() {','const go = async (x: number): Promise<void> => {','  private save(item: Item): void {','  if (ready) {','  constructor(a) {'].map(definedName),['run','Views','load','go','save',null,null])
})
