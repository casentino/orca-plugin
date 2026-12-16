import {assert,test} from 'orca/testing'
import {normalize,shortest,neighborhood,packet} from './graph.mjs'
const graph=normalize({nodes:[{id:'a',label:'Entry'},{id:'b'},{id:'c'},{id:'isolated'}],links:[{source:'a',target:'b'},{source:'b',target:'c'}]})
test('shortest path handles cycles and disconnected symbols',()=>{
  assert.deepEqual(shortest(graph,'a','c'),['a','b','c'])
  assert.deepEqual(shortest(graph,'c','a'),['c','b','a'])
  assert.deepEqual(shortest(graph,'a','isolated'),[])
})
test('blast radius follows reverse edges only',()=>{
  assert.deepEqual(neighborhood(graph,'b',3,true).nodes.map(n=>n.id),['a','b'])
  assert.deepEqual(neighborhood(graph,'b',1).nodes.map(n=>n.id),['a','b','c'])
})
test('invalid imports are refused instead of dropping relations',()=>{
  assert.throws(()=>normalize({nodes:[{id:'a'},{id:'a'}],links:[]}))
  assert.throws(()=>normalize({nodes:[{id:'a'}],links:[{source:'a',target:'missing'}]}))
  assert.throws(()=>normalize({nodes:[]}))
})
test('context retains exact source references and is bounded',()=>{
  const g=normalize({nodes:[{id:1,label:'Source',source_file:'src/file.ts',source_location:'42'}],links:[]})
  assert.ok(packet(g,['1']).includes('src/file.ts:42'))
  assert.ok(packet(g,['1']).length<=12000)
})
