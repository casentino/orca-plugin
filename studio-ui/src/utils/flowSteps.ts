// Which steps of a flow are drawn. No package imports, so the plugin tests can load it.
export const TABLE_LAYER = 'DB 테이블';

interface Step {
  layer: string | null;
  children: Step[];
  helpers: Step[];
}

/** Whether a table shows up anywhere below this step, shared code included. */
export function reachesTable(step: Step): boolean {
  return step.layer === TABLE_LAYER || step.children.some(reachesTable) || step.helpers.some(reachesTable);
}

/** The children to draw, each with its place among all of them: keys stay put when tables are hidden. */
export function shownSteps<T extends Step>(step: { children: T[] }, tables: boolean): Array<[T, number]> {
  return step.children.map((child, i): [T, number] => [child, i]).filter(([child]) => tables || child.layer !== TABLE_LAYER);
}
