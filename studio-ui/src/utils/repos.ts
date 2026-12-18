// In a merged graph every file is `<repository>/<path>`: these put each repository's code in a box of its own.
import type { FlowStep } from './../protocol';

/** The space a box keeps above its cards for its name, and around them. */
export const BOX_TOP = 34;
const BOX_SIDE = 18;

export interface RepoBox {
  repo: string;
  x: number;
  y: number;
  width: number;
  height: number;
}
export type Place = { x: number; y: number; height: number };
interface LaidNode {
  id: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  layoutOptions?: Record<string, string>;
  children?: LaidNode[];
}

export const repoOf = (file: string): string => file.split('/')[0] ?? '';
const BOX = 'repo:';

/** Wraps the cards of each repository in a node of its own, so the layout keeps them together. One repository needs no box. */
export function nestByRepo<T extends LaidNode>(graph: T): T {
  const byRepo = new Map<string, LaidNode[]>();
  for (const child of graph.children ?? []) {
    const repo = repoOf(child.id);
    (byRepo.get(repo) ?? byRepo.set(repo, []).get(repo)!).push(child);
  }
  if (byRepo.size < 2) return graph;
  return {
    ...graph,
    // Lines between cards in different boxes are laid out with the whole drawing.
    layoutOptions: { ...graph.layoutOptions, 'elk.hierarchyHandling': 'INCLUDE_CHILDREN' },
    children: [...byRepo].map(([repo, children]) => ({
      id: BOX + repo,
      layoutOptions: { ...graph.layoutOptions, 'elk.padding': `[top=${BOX_TOP},left=${BOX_SIDE},bottom=${BOX_SIDE},right=${BOX_SIDE}]` },
      children
    }))
  };
}

/** Where each card ended up in the whole drawing, and the boxes around them. */
export function unnest(placed: LaidNode): { places: Map<string, Place>; boxes: RepoBox[] } {
  const places = new Map<string, Place>();
  const boxes: RepoBox[] = [];
  const put = (node: LaidNode, x: number, y: number) =>
    places.set(node.id, { x: Math.round(x + (node.x ?? 0)), y: Math.round(y + (node.y ?? 0)), height: node.height ?? 0 });
  for (const child of placed.children ?? []) {
    if (!child.id.startsWith(BOX) || !child.children) {
      put(child, 0, 0);
      continue;
    }
    const x = child.x ?? 0;
    const y = child.y ?? 0;
    boxes.push({ repo: child.id.slice(BOX.length), x: Math.round(x), y: Math.round(y), width: Math.round(child.width ?? 0), height: Math.round(child.height ?? 0) });
    for (const card of child.children) put(card, x, y);
  }
  return { places, boxes };
}

/** The repository a flow step is in, when it is not the one the step before it was in: where the flow crosses over. */
export function repoChange(step: Pick<FlowStep, 'file' | 'at'>, parent: Pick<FlowStep, 'file' | 'at'> | null, merged: boolean): string | null {
  if (!merged) return null;
  const of = (s: Pick<FlowStep, 'file' | 'at'>) => {
    const file = s.file ?? s.at?.file;
    return file ? repoOf(file) : null;
  };
  const here = of(step);
  return here && (!parent || of(parent) !== here) ? here : null;
}
