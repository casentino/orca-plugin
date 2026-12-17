import {assert,test} from 'orca/testing'
import {readFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const folder=fileURLToPath(new URL('../studio-ui/src/components',import.meta.url))
test('every button and list says what it does on hover',async()=>{
  const bare:string[]=[]
  for(const file of (await readdir(folder)).filter(f=>f.endsWith('.tsx'))){
    const text=await readFile(join(folder,file),'utf8')
    for(const match of text.matchAll(/<(button|select)\b/g)){
      // The tag ends at the first `>` outside braces.
      let end=match.index!+match[0].length
      for(let depth=0;depth||text[end]!=='>';end++)depth+=text[end]==='{'?1:text[end]==='}'?-1:0
      if(!text.slice(match.index,end).includes('data-tip='))bare.push(`${file}:${text.slice(0,match.index).split('\n').length}`)
    }
  }
  assert.deepEqual(bare,[])
})
