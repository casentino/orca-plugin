import {publish} from './navigation.mjs';
import {createInterface} from 'node:readline';
import {readFile,realpath} from 'node:fs/promises';
import {createCliHost} from './cli-host.mjs';
import {openWindow} from './window.mjs';
import {createStudio} from './core.mjs';
import {createTools} from './mcp-tools.mjs';
import {graphLocation,readableGraph} from './location.mjs';
import {withBackend} from './combine.mjs';
import {normalize,shortest,packet} from './graph.mjs';

const fields={
  graphify_focus_node:['node'],
  graphify_show_path:['from','to'],
  graphify_show_community:['community'],
  graphify_get_context:['node']
};
const VERSION='0.44.0';
// The studio's own features, run in this process: the plugin's worker may be asleep.
const tools=createTools({
  studio:createStudio({host:createCliHost(),log:line=>process.stderr.write(line+'\n')}),
  // The project's tab in the Graph Studio window; a merged view is named, having no folder of its own.
  openStudio:(project,name)=>project.startsWith('merged:') ? openWindow(project,name) : openWindow(project),
  version:VERSION
});
async function dispatch(method,params){
  if(method==='initialize')return {protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'local-graph-studio',version:VERSION}};
  if(method==='ping')return {};
  if(method==='tools/list')return {tools:[...tools.list(),...Object.entries(fields).map(([name,keys])=>({
    name,description:name.replaceAll('_',' '),inputSchema:{type:'object',properties:Object.fromEntries(keys.map(key=>[key,{type:'string'}])),required:keys}
  }))]};
  if(method==='tools/call'&&tools.has(params.name)){
    const {text,isError}=await tools.call(params.name,params.arguments??{});
    return {content:[{type:'text',text}],...(isError&&{isError:true})};
  }
  if(method!=='tools/call'||!Object.hasOwn(fields,params.name))throw Error('Unknown method or tool');
  const root=await realpath(process.cwd());
  const file=await readableGraph(root);
  const own=graphLocation(root);
  const backend=file===await realpath(own.file).catch(()=>null)?await readFile(own.backend,'utf8').then(JSON.parse).catch(()=>null):null;
  const graph=normalize(withBackend(JSON.parse(await readFile(file,'utf8')),backend));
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
