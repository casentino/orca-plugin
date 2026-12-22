import {assert,test} from 'orca/testing'
import {MOST_CODE_LINES,codeAt} from './code.mjs'

test('a Python definition is read from its decorators to the end of its indented body',()=>{
  const py=['class Views:','    @router.post("/x")','    async def make(','        req,','    ) -> Out:','        """Makes a link.','','Not indented, still the docstring.','        """','        if req:','            return 1','','        return 2','','    def next(self):','        pass']
  const code=codeAt(py,3,'a.py','make()')
  assert.equal(code.start,2)
  assert.deepEqual(code.lines,['@router.post("/x")','async def make(','    req,',') -> Out:','    """Makes a link.','','Not indented, still the docstring.','    """','    if req:','        return 1','','    return 2'])
  assert.equal(code.more,false)
  assert.deepEqual(codeAt(py,15,'a.py','next()').lines,['def next(self):','    pass'])
  assert.deepEqual(codeAt(['x = compute(','    1,',')','y = 2'],1,'a.py','x').lines,['x = compute(','    1,',')'])
})

test('code in other languages ends where its brackets close and its line does not go on',()=>{
  const ts=['export async function load(id: string): Promise<Out> {','  const s = "}";','  // }','  return `${id}','}`;','}','const f = async (a) =>','  a','    .then(x => x)','    ?.y;','const plain = 1;','@Component()','class Box {','  run() { return 1 }','}']
  assert.deepEqual(codeAt(ts,1,'a.ts','load()').lines,ts.slice(0,6),'brackets in strings and comments do not count')
  assert.deepEqual(codeAt(ts,7,'a.ts','f').lines,ts.slice(6,10),'an arrow and a chain go on')
  assert.deepEqual(codeAt(ts,11,'a.ts','plain').lines,['const plain = 1;'])
  assert.deepEqual(codeAt(ts,13,'a.ts','Box').lines,ts.slice(11,15))
  assert.deepEqual(codeAt(ts,14,'a.ts','run()').lines,['run() { return 1 }'],'a method loses the indent of its class')
  const nested=['const say = (xs) => `- ${xs.map(f => `\\`${f}\\``).join(\' \')}`;','const next = 1;']
  assert.deepEqual(codeAt(nested,1,'a.ts','say').lines,[nested[0]],'a template inside a template')
  const odd=['const name = (b) => b.replace(/^refs\\/heads\\//, "") || b.x / 2;','const api = {','  open(a) {','    return [a];','  },','  shut: 1,','};']
  assert.deepEqual(codeAt(odd,1,'a.ts','name').lines,[odd[0]],'slashes in a regex are no comment, and a division is no regex')
  assert.deepEqual(codeAt(odd,3,'a.ts','open()').lines,['open(a) {','  return [a];','},'],'a method in an object ends with its comma')
})

test('code that moved is found by its name, a long body is cut, and a file is read from its top',()=>{
  const ts=['// moved','','function moved() {','  return 1','}']
  assert.equal(codeAt(ts,1,'a.ts','moved()').start,3)
  const long=['function big() {',...Array.from({length:MOST_CODE_LINES+20},(_,i)=>`  call(${i})`),'}']
  const code=codeAt(long,1,'a.ts','big()')
  assert.equal(code.lines.length,MOST_CODE_LINES);assert.equal(code.more,true)
  assert.deepEqual(codeAt(['a','b','',''],null,'a.ts',null),{start:1,lines:['a','b'],more:false})
  assert.equal(codeAt(ts,9,'a.ts','gone()'),null)
})
