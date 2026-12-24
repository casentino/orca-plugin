// In a merged graph every file is `<repository>/<path>`: these put each repository's code in a box of its own.
import type { FlowStep } from './../protocol';

/** The space a box keeps above its cards for its name, and around them. */
export const BOX_TOP = 34;
export const BOX_SIDE = 18;

export interface RepoBox {
  /** What the box holds: a repository's name, or the tables. */
  repo: string;
  /** The name shown on it, when it says more than `repo`: its role, as 「BE · api」. */
  label?: string;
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
/** The box the tables of every repository share; see TABLES in cards.mjs. */
export const TABLES_BOX = 'DB';
const BOX = 'repo:';

/** Which box a card goes in, by its file. */
export type KeyOf = (file: string) => string;
/** What a repository is for, as the features tab sorted it. */
export type Role = 'FE' | 'BE';
/** How the cards are boxed: by repository in a merged graph, with each box's role once boundaries are asked for. */
export interface BoxPlan {
  keyOf: KeyOf;
  roles?: Map<string, Role>;
  /** The repository's name to show for a box, when it is not the key (a worktree's folder name). */
  names?: Record<string, string>;
}

/** The tables in one box; the rest by repository, or all in the one project's box (`single`, its name). */
export function keyOfCards(cards: Array<{ file: string; tables?: boolean }>, single: string | null): KeyOf {
  const tables = new Set(cards.filter((card) => card.tables).map((card) => card.file));
  return (file) => (tables.has(file) ? TABLES_BOX : (single ?? repoOf(file)));
}

const BACK = new Set(['django', 'fastapi']);
const FRONT = new Set(['web', 'rn', 'ios', 'android']);
/** A project is BE when all it was sorted into is a server, FE when all is screens or pages. Both or neither: no role, rather than a guess. */
export function rolesOf(areas: Array<{ project: string; kind: string }>): Map<string, Role> {
  const kinds = new Map<string, Set<string>>();
  for (const area of areas) {
    if (area.kind === 'library' || area.kind === 'other') continue;
    (kinds.get(area.project) ?? kinds.set(area.project, new Set()).get(area.project)!).add(area.kind);
  }
  const roles = new Map<string, Role>();
  for (const [project, found] of kinds) {
    if ([...found].every((kind) => BACK.has(kind))) roles.set(project, 'BE');
    else if ([...found].every((kind) => FRONT.has(kind))) roles.set(project, 'FE');
  }
  return roles;
}

/** The name on a box: 「DB」, 「BE · api」, or the repository's name alone when its role is not known. */
export const boxLabel = (repo: string, roles?: Map<string, Role>, names?: Record<string, string>): string => {
  if (repo === TABLES_BOX) return TABLES_BOX;
  const role = roles?.get(repo);
  const name = names?.[repo] || repo;
  return role ? `${role} · ${name}` : name;
};

export interface CardEdge {
  id: string;
  sources: string[];
  targets: string[];
  fromFile: string;
  toFile: string;
}
export interface RepoLink {
  fromFile: string;
  toFile: string;
  relation: string;
}
type Laid = { repo: string; laid: LaidNode };

/** Each repository's cards with the lines among them, to lay out alone in its box. Only asked for in a merged view. */
export function repoParts(children: LaidNode[], edges: CardEdge[], options: Record<string, string>, keyOf: KeyOf = repoOf): Array<{ repo: string; graph: LaidNode & { edges: CardEdge[] } }> | null {
  const byRepo = new Map<string, LaidNode[]>();
  for (const child of children) {
    const repo = keyOf(child.id);
    (byRepo.get(repo) ?? byRepo.set(repo, []).get(repo)!).push(child);
  }
  // In a merged view even one repository gets its box, so a drawing always says whose code it is.
  if (!byRepo.size) return null;
  return [...byRepo].map(([repo, cards]) => ({
    repo,
    graph: {
      id: repo,
      layoutOptions: { ...options, 'elk.padding': `[top=${BOX_TOP},left=${BOX_SIDE},bottom=${BOX_SIDE},right=${BOX_SIDE}]` },
      children: cards,
      edges: edges.filter((e) => keyOf(e.fromFile) === repo && keyOf(e.toFile) === repo)
    }
  }));
}

/** The boxes as one drawing: a repository that calls another's API goes in the first column, one that only answers in the last.
 * With roles, FE first and BE after it whatever they call; the tables are always last. */
export function repoRoot(parts: Laid[], links: RepoLink[], options: Record<string, string>, keyOf: KeyOf = repoOf, roles?: Map<string, Role>): LaidNode & { edges: Array<{ id: string; sources: string[]; targets: string[] }> } {
  const calls = new Set<string>();
  const answers = new Set<string>();
  const pairs = new Set<string>();
  for (const link of links) {
    const from = keyOf(link.fromFile);
    const to = keyOf(link.toFile);
    if (from === to) continue;
    pairs.add(`${from}\n${to}`);
    if (link.relation === 'calls_api') {
      calls.add(from);
      answers.add(to);
    }
  }
  // Columns, not first and last layers: a box that only answers can still use the tables, and two last layers cannot be joined.
  const column = (repo: string) => {
    if (repo === TABLES_BOX) return 3;
    const role = roles?.get(repo);
    if (role) return role === 'FE' ? 0 : 2;
    return calls.has(repo) && !answers.has(repo) ? 0 : answers.has(repo) && !calls.has(repo) ? 2 : 1;
  };
  return {
    id: 'root',
    // Boxes no line joins would each be laid out alone and stacked, a FE box above its BE: kept as one drawing, they stand in their columns.
    layoutOptions: { ...options, 'elk.partitioning.activate': 'true', 'elk.separateConnectedComponents': 'false' },
    children: parts.map(({ repo, laid }) => ({ id: BOX + repo, width: laid.width ?? 0, height: laid.height ?? 0, layoutOptions: { 'elk.partitioning.partition': String(column(repo)) } })),
    edges: [...pairs].map((pair, i) => {
      const [from, to] = pair.split('\n');
      return { id: `r${i}`, sources: [BOX + from], targets: [BOX + to] };
    })
  };
}

/** Where each card ended up in the whole drawing, and the boxes around them. */
export function joinRepos(parts: Laid[], root: LaidNode): { places: Map<string, Place>; boxes: RepoBox[] } {
  const places = new Map<string, Place>();
  const boxes: RepoBox[] = [];
  for (const { repo, laid } of parts) {
    const at = root.children?.find((c) => c.id === BOX + repo);
    const x = Math.round(at?.x ?? 0);
    const y = Math.round(at?.y ?? 0);
    boxes.push({ repo, x, y, width: Math.round(laid.width ?? 0), height: Math.round(laid.height ?? 0) });
    for (const card of laid.children ?? []) places.set(card.id, { x: Math.round(x + (card.x ?? 0)), y: Math.round(y + (card.y ?? 0)), height: card.height ?? 0 });
  }
  return { places, boxes };
}

/** A drawing with no boxes: where each card is. */
export function flatPlaces(placed: LaidNode): Map<string, Place> {
  return new Map((placed.children ?? []).map((child) => [child.id, { x: Math.round(child.x ?? 0), y: Math.round(child.y ?? 0), height: child.height ?? 0 }]));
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
