import {architecture,aggregate} from '../src/architecture.mjs';
import {normalize,index,neighborhood,shortest,subgraph,packet} from '../src/graph.mjs';
const $=id=>document.getElementById(id),NS='http://www.w3.org/2000/svg';
let graph={nodes:[],links:[]},selected='',lens='map',pins=new Set(),shown=graph;
const colors=['#79cdb9','#8eaafa','#e4b779','#cc99df','#85bcdc','#d99393'];
function status(message,error=false){$('status').textContent=message;$('status').className=error?'error':'';}
function options(id,values,label){const el=$(id);el.replaceChildren(new Option(label,''),...values.map(v=>new Option(v,v)));}
function accept(raw){const next=normalize(raw);graph=next;$('workspace').hidden=false;$('search').value='';$('packet').value='';selected='';pins.clear();lens='map';options('community',[...new Set(graph.nodes.map(n=>n.community))].sort(),'모든 커뮤니티');options('language',[...new Set(graph.nodes.map(n=>n.language))].sort(),'모든 언어');options('folder',[...new Set(graph.nodes.map(n=>n.file.split('/')[0]))].sort(),'모든 폴더');options('relation',[...new Set(graph.links.map(e=>e.relation))].sort(),'모든 관계');status('그래프를 불러왔습니다. 데이터는 외부로 전송하지 않습니다.');render();}
function filtered(){const q=$('search').value.toLowerCase();const nodes=graph.nodes.filter(n=>(!q||(n.label+' '+n.file).toLowerCase().includes(q))&&(!$('community').value||n.community===$('community').value)&&(!$('folder').value||n.file.split('/')[0]===$('folder').value)&&(!$('language').value||n.language===$('language').value));const g=subgraph(graph,new Set(nodes.map(n=>n.id)));if($('relation').value)g.links=g.links.filter(e=>e.relation===$('relation').value);if(!$('inferred').checked)g.links=g.links.filter(e=>!e.inferred);return g;}
function svg(tag,attrs,text){const e=document.createElementNS(NS,tag);for(const [k,v]of Object.entries(attrs))e.setAttribute(k,String(v));if(text!==undefined)e.textContent=text;return e;}
function draw(g){
  const canvas=$('graph');canvas.replaceChildren();
  const grouped=lens==='map'&&g.nodes.length>5000;
  if(grouped)g=aggregate(g);
  // A deterministic, bounded layout; the full index remains available in the symbol picker.
  const nodes=g.nodes.slice(0,350), ids=new Set(nodes.map(n=>n.id)),communities=[...new Set(nodes.map(n=>n.community))],pos=new Map();
  const groups=new Map(communities.map(c=>[c,nodes.filter(n=>n.community===c)]));
  communities.forEach((c,i)=>{const a=2*Math.PI*i/communities.length;const cx=450+(communities.length>1?260*Math.cos(a):0),cy=325+(communities.length>1?200*Math.sin(a):0);const members=groups.get(c);members.forEach((n,j)=>{const angle=j*2.399963,r=Math.min(125,55*Math.sqrt(j))*Math.sqrt(j/Math.max(1,members.length-1));pos.set(n.id,[cx+r*Math.cos(angle),cy+r*Math.sin(angle)]);});});
  if((lens==='ego'||lens==='blast')&&selected){
    const ix=index(g),levels=new Map([[selected,0]]),queue=[selected];
    for(let i=0;i<queue.length;i++){
      const id=queue[i];
      for(const edge of [...(ix.incoming.get(id)??[]),...(ix.outgoing.get(id)??[])]){
        const forward=edge.source===id, peer=forward?edge.target:edge.source;
        if(!levels.has(peer)){levels.set(peer,levels.get(id)+(forward?1:-1));queue.push(peer);}
      }
    }
    const layers=new Map();
    for(const node of nodes){const level=levels.get(node.id)??0;if(!layers.has(level))layers.set(level,[]);layers.get(level).push(node);}
    const ordered=[...layers.keys()].sort((a,b)=>a-b);
    ordered.forEach((key,column)=>layers.get(key).forEach((node,row)=>pos.set(node.id,[60+column*730/Math.max(1,ordered.length-1),40+(row+1)*550/(layers.get(key).length+1)])));
  }
  for(const e of g.links.filter(e=>ids.has(e.source)&&ids.has(e.target)).slice(0,1800)){const [x1,y1]=pos.get(e.source),[x2,y2]=pos.get(e.target);canvas.append(svg('line',{x1,y1,x2,y2,stroke:'#7c8ca1','stroke-opacity':.3,'stroke-dasharray':e.inferred?'4 4':'none'}));}
  for(const n of nodes){const [x,y]=pos.get(n.id),group=svg('g',{tabindex:0,role:'button','aria-label':n.label});group.append(svg('circle',{cx:x,cy:y,r:selected===n.id?10:6,fill:colors[communities.indexOf(n.community)%colors.length],stroke:pins.has(n.id)?'#fff':'none','stroke-width':3}),svg('title',{},n.label+' · '+n.file));if(nodes.length<70||selected===n.id)group.append(svg('text',{x:x+(x>600?-14:14),y:y+5,'text-anchor':x>600?'end':'start'},n.label.slice(0,28)));const activate=()=>{if(grouped){$('community').value=n.id;render();}else choose(n.id);};group.onclick=activate;group.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();activate();}};canvas.append(group);}
  if(g.nodes.length>350)status(`${g.nodes.length}개 중 350개를 표시합니다. 필터로 범위를 줄이세요.`);
}
function inspect(){const ix=index(graph),n=ix.byId.get(selected);$('inspector').textContent=n?`${n.label}\n${n.file}:${n.line}\n커뮤니티 ${n.community} · ${n.language}\n\n들어오는 관계\n${ix.incoming.get(n.id).slice(0,30).map(e=>`${ix.byId.get(e.source).label} → ${e.relation}`).join('\n')}\n\n나가는 관계\n${ix.outgoing.get(n.id).slice(0,30).map(e=>`${e.relation} → ${ix.byId.get(e.target).label}`).join('\n')}`:'노드를 선택하세요.';$('pins').textContent=[...pins].map(id=>ix.byId.get(id)?.label).join(' · ')||'고정한 심볼이 없습니다.';}
function choose(id){selected=id;render();}
function render(){
  const flowActive=['ego','blast'].includes(lens);
  $('flowModes').hidden=!flowActive;
  $('flow').setAttribute('aria-pressed',String(flowActive));
  $('source').disabled=!index(graph).byId.get(selected)?.file;
  $('pin').disabled=!selected;
  $('path').disabled=pins.size!==2;
  $('depth').hidden=!['ego','blast'].includes(lens);
  let g=filtered();if((lens==='ego'||lens==='blast')&&selected)g=neighborhood(g,selected,Number($('depth').value),lens==='blast');shown=g;
  $('metrics').textContent=`${g.nodes.length} symbols · ${g.links.length} relations · ${new Set(g.nodes.map(n=>n.community)).size} communities`;
  $('symbols').replaceChildren(new Option('심볼 선택',''),...g.nodes.map(n=>new Option(n.label+' · '+n.file,n.id)));$('symbols').value=selected;
  for(const b of document.querySelectorAll('[data-lens]'))b.setAttribute('aria-pressed',String(b.dataset.lens===lens));
  $('graph').hidden=lens==='risk';$('graph').style.display=lens==='risk'?'none':'block';$('risks').hidden=lens!=='risk';
  if(lens==='risk'){
    const ix=index(g),top=[...g.nodes].sort((a,b)=>(ix.incoming.get(b.id).length+ix.outgoing.get(b.id).length)-(ix.incoming.get(a.id).length+ix.outgoing.get(a.id).length)).slice(0,12);
    $('risks').replaceChildren();const note=document.createElement('p');note.textContent='연결 수가 높은 심볼입니다. 결함 판정이 아니며, 구조 검토의 출발점입니다.';$('risks').append(note);
    const report=architecture(g);
    const summary=document.createElement('p');
    summary.textContent='커뮤니티 내부 관계 '+Math.round(report.cohesion*100)+'% · 커뮤니티 간 추론 관계 '+report.surprises.length+'개';
    $('risks').append(summary);
    for(const cycle of report.cycles){
      const b=document.createElement('button');b.textContent='순환 · '+cycle.join(' → ');
      b.onclick=()=>{pins=new Set(cycle);choose(cycle[0]);$('task').value='Break Cycle';$('context').click();};
      $('risks').append(b);
    }
    for(const n of top){const b=document.createElement('button');b.textContent=`${n.label} · ${ix.incoming.get(n.id).length} in / ${ix.outgoing.get(n.id).length} out`;b.onclick=()=>{selected=n.id;lens='ego';render();};$('risks').append(b,document.createElement('br'));}
  }else draw(g);if(!g.nodes.length && graph.nodes.length)status('조건에 맞는 심볼이 없습니다. 검색어나 필터를 변경하세요.');inspect();
}
async function run(fn){try{await fn();}catch(e){status(e.message||String(e),true);}}
$('load').onclick=()=>run(async()=>{if(!globalThis.orca)throw Error('현재 프로젝트 읽기는 Orca 안에서 사용할 수 있습니다.');accept(await orca.plugin.request('graph.load',{}));});
$('import').onchange=()=>run(async()=>{const file=$('import').files[0];if(!file)return;if(file.size>20*1024*1024)throw Error('Import limit: 20 MB');accept(JSON.parse(await file.text()));});
$('demo').onclick=()=>accept({nodes:[{id:'ui',label:'Graph panel',community:'UI',source_file:'panel/main.mjs',language:'JavaScript'},{id:'core',label:'Graph engine',community:'Core',source_file:'src/graph.mjs',language:'JavaScript'},{id:'worker',label:'Workspace loader',community:'Core',source_file:'src/worker.mjs',language:'JavaScript'}],links:[{source:'ui',target:'core',relation:'IMPORTS'},{source:'worker',target:'core',relation:'IMPORTS'},{source:'ui',target:'worker',relation:'REQUESTS'}]});
for(const id of ['search','community','language','inferred','depth','folder','relation'])$(id).addEventListener(id==='search'?'input':'change',render);
for(const b of document.querySelectorAll('[data-lens]'))b.onclick=()=>{lens=b.dataset.lens;render();};
$('symbols').onchange=()=>choose($('symbols').value);
$('pin').onclick=()=>{if(!selected)return;pins.has(selected)?pins.delete(selected):pins.add(selected);render();};
$('context').onclick=()=>{$('packet').value=$('task').value+'\n\n'+packet(graph,pins.size?[...pins]:[selected]);$('packet').focus();$('packet').select();};
$('path').onclick=()=>{if(pins.size!==2){status('심볼 두 개를 고정하세요.',true);return;}const [a,b]=pins,path=shortest(filtered(),a,b);if(!path.length){status('현재 필터 안에 연결 경로가 없습니다.',true);return;}lens='map';render();shown=subgraph(filtered(),new Set(path));draw(shown);status('최단 경로 (관계 방향 무시): '+path.map(id=>index(graph).byId.get(id).label).join(' → '));};
$('export').onclick=()=>run(async()=>{if(!globalThis.orca)throw Error('SVG 저장은 Orca 안에서 사용할 수 있습니다.');const text=new XMLSerializer().serializeToString($('graph'));const result=await orca.files.saveAs({suggestedName:'code-graph.svg',mimeType:'image/svg+xml',data:text});if(result.status==='saved')status('SVG 저장을 요청했습니다.');});
render();

if(globalThis.orca?.document)orca.document.onDidChange(doc=>run(()=>accept(JSON.parse(doc.content.text))));
for(const id of ['scan']){
  $(id).onclick=()=>run(async()=>{
    status('Graphify 분석 중…');
    await orca.plugin.request('graph.scan',{full:id==='scan'},{timeoutMs:120000});
    accept(await orca.plugin.request('graph.load',{}));
  });
}
$('source').onclick=()=>run(async()=>{
  const node=index(graph).byId.get(selected);
  if(!node?.file)throw Error('소스 파일이 있는 심볼을 선택하세요.');
  await orca.plugin.request('graph.source',{file:node.file});
});
$('ask').onclick=()=>run(async()=>{
  $('context').click();
  if(!selected&&!pins.size)throw Error('심볼을 선택하세요.');
  if(confirm('표시된 컨텍스트를 새 Codex 에이전트로 전송할까요?'))await orca.plugin.request('graph.ask',{prompt:$('packet').value});
});
$('png').onclick=()=>run(async()=>{
  const markup=new XMLSerializer().serializeToString($('graph'));
  const image=new Image();
  image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(markup);
  await image.decode();
  const canvas=document.createElement('canvas');
  canvas.width=900;canvas.height=650;
  canvas.getContext('2d').drawImage(image,0,0,900,650);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  await orca.files.saveAs({suggestedName:'code-graph.png',mimeType:'image/png',data:await blob.arrayBuffer()});
});

$('agents').onclick=()=>run(async()=>{
  const agents=await orca.plugin.request('graph.agents',{});
  $('target').replaceChildren(...agents.filter(a=>a.agent&&a.state!=='done').map(a=>new Option(a.title||a.agent,a.terminalId)));
});
for(const id of ['draft','send'])$(id).onclick=()=>run(async()=>{
  if(!$('target').value)throw Error('대상 에이전트를 선택하세요.');
  $('context').click();
  if(confirm('선택한 에이전트에 컨텍스트를 '+(id==='send'?'전송':'입력')+'할까요?'))
    await orca.plugin.request('graph.transfer',{terminalId:$('target').value,text:$('packet').value,enter:id==='send'});
});
let tracking=false,stateBefore=null;
const ordinaryLoad=$('load').onclick;
$('load').onclick=async()=>{await ordinaryLoad();tracking=!$('status').classList.contains('error');stateBefore=null;};
for(const id of ['demo','import']){
  $(id).addEventListener(id==='demo'?'click':'change',()=>{tracking=false;});
}
async function observe(){
  if(tracking && !document.hidden)try{
    const state=await orca.plugin.request('graph.state',{});
    if(stateBefore && (state.workspace!==stateBefore.workspace||state.modified!==stateBefore.modified))await ordinaryLoad();
    if(state.action && state.action.token!==stateBefore?.action?.token){
      const action=state.action;
      $('search').value='';$('folder').value='';$('community').value=action.community??'';$('language').value='';
      selected=action.ids[0];lens=action.name==='graphify_focus_node'?'ego':'map';render();
      if(action.name==='graphify_show_path')draw(subgraph(graph,new Set(action.ids)));
    }
    stateBefore=state;
  }catch(error){status(error.message,true);}
  setTimeout(observe,2500);
}
if(globalThis.orca&&!orca.document)setTimeout(observe,2500);

$('flow').onclick=()=>{lens='ego';render();};
$('reload').onclick=()=>$('load').click();
document.addEventListener('keydown',event=>{
  if(event.key==='/' && !event.target.matches('input,select,textarea')){
    event.preventDefault();$('search').focus();
  }
});
