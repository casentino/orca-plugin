import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile,rename} from 'node:fs/promises';
import {homedir} from 'node:os';
import path from 'node:path';
const directory=path.join(homedir(),'.local','state','local-graph-studio');
function destination(root){
  return path.join(directory,createHash('sha256').update(root).digest('hex')+'.json');
}
export async function publish(root,action){
  await mkdir(directory,{recursive:true,mode:0o700});
  const token=randomUUID(),target=destination(root),temporary=target+'.'+token;
  await writeFile(temporary,JSON.stringify({token,...action}),{mode:0o600,flag:'wx'});
  await rename(temporary,target);
}
export async function latest(root){
  try{return JSON.parse(await readFile(destination(root),'utf8'));}
  catch(error){if(error.code==='ENOENT')return null;throw error;}
}
