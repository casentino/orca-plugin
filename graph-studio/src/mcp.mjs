import {publish} from './navigation.mjs';
import {createInterface} from 'node:readline';
import {readFile,realpath} from 'node:fs/promises';
import path from 'node:path';
import {normalize,shortest,packet} from './graph.mjs';

const fields={
  graphify_focus_node:['node'],
  graphify_show_path:['from','to'],
  graphify_show_community:['community'],
  graphify_get_context:['node']
};
async function dispatch(method,params){
  if(method==='initialize')return {protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'local-graph-studio',version:'0.2.0'}};
  if(method==='ping')return {};
  if(method==='tools/list')return {tools:Object.entries(fields).map(([name,keys])=>({
    name,description:name.replaceAll('_',' '),inputSchema:{type:'object',properties:Object.fromEntries(keys.map(key=>[key,{type:'string'}])),required:keys}
  }))};
  if(method!=='tools/call'||!Object.hasOwn(fields,params.name))throw Error('Unknown method or tool');
  const root=await realpath(process.cwd());
  const file=await realpath(path.join(root,'graphify-out','graph.json'));
  if(!file.startsWith(root+path.sep))throw Error('Graph outside workspace');
  const graph=normalize(JSON.parse(await readFile(file,'utf8')));
  const args=params.arguments;
  function resolve(key){
    const matches=graph.nodes.filter(n=>n.id===args[key]);
    if(!matches.length)matches.push(...graph.nodes.filter(n=>n.label===args[key]));
    if(matches.length!==1)throw Error('Use an unambiguous symbol id');
    return matches[0].id;
  }
  let ids;
  if(params.name==='graphify_show_path')ids=shortest(graph,resolve('from'),resolve('to'));
  else if(params.name==='graphify_show_community')ids=graph.nodes.filter(n=>n.community===args.community).map(n=>n.id);
  else ids=[resolve('node')];
  if(ids.length && params.name!=='graphify_get_context')await publish(root,{name:params.name,ids:ids.slice(0,1000),community:args.community});
  return {content:[{type:'text',text:ids.length?packet(graph,ids):'No matches'}]};
}
for await(const line of createInterface({input:process.stdin})){
  let request;
  try{
    request=JSON.parse(line);
    if(request.id===undefined)continue;
    const result=await dispatch(request.method,request.params??{});
    process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:request.id,result})+'\n');
  }catch(error){
    process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:request?.id??null,error:{code:-32602,message:error.message}})+'\n');
  }
}
