import {latest} from './navigation.mjs';
import {open,realpath,stat} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import {normalize} from './graph.mjs';

export default function activate(orca){
  async function current(){
    const context=await orca.host.call('workspace.readContext',{});
    if(!context?.workspaceId)throw Error('Open a local workspace first');
    const {workspaces}=await orca.host.call('workspace.list',{});
    const workspace=workspaces.find(w=>w.id===context.workspaceId);
    if(!workspace || (workspace.hostId && workspace.hostId!=='local'))throw Error('Only local workspaces are supported');
    return workspace;
  }
  orca.panels.handle('graph.state',async()=>{
    const workspace=await current(),root=await realpath(workspace.path);
    let modified=null;
    try{modified=(await stat(path.join(root,'graphify-out','graph.json'))).mtimeMs;}catch(error){if(error.code!=='ENOENT')throw error;}
    return {workspace:workspace.id,modified,action:await latest(root)};
  });
  orca.panels.handle('graph.agents',async()=> (await orca.host.call('agents.list',{})).agents);
  orca.panels.handle('graph.transfer',async ({terminalId,text,enter})=>{
    const agents=(await orca.host.call('agents.list',{})).agents;
    if(!agents.some(agent=>agent.terminalId===terminalId && agent.agent && agent.state!=='done'))throw Error('선택한 에이전트가 종료되었습니다.');
    return orca.host.call('terminal.sendText',{terminalId,text:String(text).replace(/[\x00-\x1f\x7f]/g,' ').slice(0,14000),enter:enter===true});
  });
  let busy=false;
  orca.panels.handle('graph.scan',async ({full})=>{
    if(busy)throw Error('분석이 진행 중입니다.');
    busy=true;
    try {
      const workspace=await current();
      await promisify(execFile)('graphify',full?['extract','.','--code-only']:['update','.'],{cwd:workspace.path,timeout:300000,maxBuffer:2000000});
      return true;
    } finally {busy=false;}
  });
  orca.panels.handle('graph.source',async ({file})=>{
    const workspace=await current();
    const root=await realpath(workspace.path);
    const target=await realpath(path.resolve(root,file));
    if(!target.startsWith(root+path.sep))throw Error('프로젝트 밖의 파일입니다.');
    return orca.host.call('editor.open',{workspaceId:workspace.id,path:target});
  });
  orca.panels.handle('graph.ask',async ({prompt})=>{
    const workspace=await current();
    return orca.host.call('agent.launch',{workspaceId:workspace.id,agent:'codex',prompt:String(prompt).slice(0,14000)});
  });
  orca.panels.handle('graph.load',async()=>{
    const workspace=await current();
    const root=await realpath(workspace.path), file=await realpath(path.join(root,'graphify-out','graph.json'));
    if(!file.startsWith(root+path.sep))throw Error('Graph symlink points outside workspace');
    const handle=await open(file,'r');
    try{
      const stat=await handle.stat();if(!stat.isFile()||stat.size>700000)throw Error('Graph must be a regular file below 700 KB. Use Import JSON for larger graphs.');
      const buffer=Buffer.alloc(700001);let total=0;
      while(total<buffer.length){const {bytesRead}=await handle.read(buffer,total,buffer.length-total,null);if(!bytesRead)break;total+=bytesRead;}
      if(total>700000)throw Error('Graph exceeds 700 KB');
      return normalize(JSON.parse(buffer.subarray(0,total).toString('utf8')));
    }finally{await handle.close();}
  });
}
