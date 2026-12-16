// Iterative depth-first search avoids overflowing the worker stack on deep import chains.
export function architecture(graph) {
  const adjacency = new Map(graph.nodes.map(node => [node.id, []]));
  const communities = new Map(graph.nodes.map(node => [node.id, node.community]));
  let internal = 0;
  const surprises = [];
  for (const edge of graph.links) {
    if (/import/i.test(edge.relation)) adjacency.get(edge.source).push(edge.target);
    if (communities.get(edge.source) === communities.get(edge.target)) internal++;
    else if (edge.inferred) surprises.push(edge);
  }
  const visited = new Set(), active = new Set(), cycles = [];
  for (const node of graph.nodes) {
    if (visited.has(node.id)) continue;
    const stack = [{id:node.id, cursor:0}];
    visited.add(node.id);
    active.add(node.id);
    while (stack.length) {
      const frame = stack.at(-1);
      const next = adjacency.get(frame.id)[frame.cursor++];
      if (next === undefined) {
        active.delete(frame.id);
        stack.pop();
      } else if (active.has(next) && cycles.length < 30) {
        const start = stack.findIndex(item => item.id === next);
        cycles.push([...stack.slice(start).map(item => item.id), next]);
      } else if (!visited.has(next)) {
        visited.add(next);
        active.add(next);
        stack.push({id:next,cursor:0});
      }
    }
  }
  return {cycles,surprises,cohesion:graph.links.length ? internal/graph.links.length : 0};
}

export function aggregate(graph) {
  const membership = new Map(graph.nodes.map(node=>[node.id,node.community]));
  const counts = new Map(), links = new Map();
  for(const group of membership.values()) counts.set(group,(counts.get(group)??0)+1);
  for(const edge of graph.links){
    const source=membership.get(edge.source), target=membership.get(edge.target);
    if(source===target)continue;
    const key=JSON.stringify([source,target]);
    if(!links.has(key))links.set(key,{source,target});
  }
  return {nodes:[...counts].map(([id,count])=>({id,community:id,label:id+' · '+count,file:''})),links:[...links.values()]};
}
