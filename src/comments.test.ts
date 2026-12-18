import {assert,test} from 'orca/testing'
import {commentAt} from './comments.mjs'

test('the comment written above code, or its docstring, is read without its markers',()=>{
  const ts=['import x from "y";','','/**',' * Loads the winners.',' * @param id the event',' */','export async function load(id) {','  // inside','}','// one line','// and another','@Component()','class Box {}','const plain = 1;']
  assert.equal(commentAt(ts,7,'a.ts'),'Loads the winners.\n@param id the event')
  assert.equal(commentAt(ts,13,'a.ts'),'one line\nand another','decorators between are passed over')
  assert.equal(commentAt(ts,14,'a.ts'),null)
  const py=['#!/usr/bin/env python','"""Storage views."""','','# Kept for old clients.','@router.post("/x")','async def make(','    req,',') -> Out:','    """Makes a download link.','','    Valid for an hour.','    """','    return 1','def bare():','    return 2']
  assert.equal(commentAt(py,6,'a.py'),'Makes a download link.\n\nValid for an hour.\n---\nKept for old clients.')
  assert.equal(commentAt(py,14,'a.py'),null)
  assert.equal(commentAt(py,null,'a.py'),'Storage views.','a file says what it is at its top')
  assert.equal(commentAt(['def f():','    """Short."""','    pass'],1,'b.py'),'Short.')
  assert.equal(commentAt(ts,null,'a.ts'),null)
})
test('only comment lines count, a docstring belongs to its own def, and a top comment touching code is that code\'s',()=>{
  assert.equal(commentAt(['/** A */','function a() {}','const b = 1; /* trailing */','function c() {}'],4,'a.ts'),null)
  assert.equal(commentAt(['X = 1','','def f():','    """f doc."""'],1,'a.py'),null)
  assert.equal(commentAt(['class K:','    size = 1','    def m(self):','        """m doc."""'],2,'a.py'),null)
  assert.equal(commentAt(['/** Does x */','function f() {}'],null,'a.ts'),null)
  assert.equal(commentAt(['// The file.','','function f() {}'],null,'a.ts'),'The file.')
  assert.equal(commentAt(['// Finds the calls.','import {x} from "y";'],null,'a.mjs'),'Finds the calls.','a top comment above the imports is the file\'s')
  assert.equal(commentAt(['# Storage.','from x import y'],null,'a.py'),'Storage.')
})
