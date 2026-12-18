// Written for this plugin: which addresses of the domain list are ticked. Nothing picked is the whole summary, which stands for all of them.

/** Whether an address shows ticked: picked, or nothing picked at all. */
export function entryOn(selected: string[], id: string): boolean {
  return selected.length === 0 || selected.includes(id);
}

/** The picks after ticking or unticking `id`. Unticking one in the summary draws all the others. */
export function entryToggle(selected: string[], all: string[], id: string): string[] {
  if (selected.length === 0) return all.filter((other) => other !== id).length ? all.filter((other) => other !== id) : [];
  return selected.includes(id) ? selected.filter((other) => other !== id) : [...selected, id];
}
