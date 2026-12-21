// Which domains, screens or pages a drawing shows. No package imports, so the plugin tests can load it.
/** Stands for every domain: what is left when the last one is unticked. */
export const ALL_UNITS = '*';

interface Choice {
  id: string;
  entries: number;
  files: number;
}

/** The ids to draw. Never picked: the biggest one, so a large project opens quickly. */
export function shownUnitIds(unitIds: string[], choices: Choice[]): string[] {
  if (unitIds.includes(ALL_UNITS)) return choices.map((unit) => unit.id);
  const known = unitIds.filter((id) => choices.some((unit) => unit.id === id));
  return known.length ? known : [...choices].sort((a, b) => b.entries - a.entries || b.files - a.files).slice(0, 1).map((unit) => unit.id);
}

/** Ticks or unticks one domain. None left, or every one ticked, is all of them. */
export function unitToggle(picked: string[], all: string[], id: string): string[] {
  const current = picked.includes(ALL_UNITS) ? all : picked;
  const next = current.includes(id) ? current.filter((other) => other !== id) : [...current, id];
  return !next.length || all.every((other) => next.includes(other)) ? [ALL_UNITS] : next;
}
