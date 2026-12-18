// Where the person was before moving to linked code from the inspector: the code shown and the code drawn around.
export interface Spot {
  selected: string | null;
  focus: string | null;
  label: string;
}
const MOST = 30;

/** Adds a place to go back to; the same place twice in a row is one step. */
export function pushSpot(stack: Spot[], spot: Spot): Spot[] {
  const top = stack[stack.length - 1];
  if (top && top.selected === spot.selected && top.focus === spot.focus) return stack;
  return [...stack, spot].slice(-MOST);
}

/** The last place, and what is left to go back to after it. */
export function popSpot(stack: Spot[]): { spot: Spot | null; rest: Spot[] } {
  return { spot: stack[stack.length - 1] ?? null, rest: stack.slice(0, -1) };
}

/** The line a graph location such as `L47` or `L12-L30` starts at. */
export const lineOf = (location: string | undefined): number | undefined => Number(/\d+/.exec(location ?? '')?.[0]) || undefined;
