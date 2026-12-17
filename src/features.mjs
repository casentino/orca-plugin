// Reads what features.py wrote: the domains, screens and pages of one or more projects.
export const FEATURES_VERSION = 1;
const SHOWN = 400;

/** Projects are `{name, features}`. In a merged view, ids and files start with the project's name. */
export function createFeatures(projects, merged) {
  const units = new Map();
  for (const [p, {name, features}] of projects.entries()) {
    const areas = new Map(features.areas.map(a => [a.id, a]));
    for (const unit of features.units) units.set(`${p}/${unit.id}`, {...unit, key:`${p}/${unit.id}`, project:p, projectName:name, areaInfo:areas.get(unit.area), uses:[], usedBy:[]});
    for (const [from, to, count] of features.links) {
      const a = units.get(`${p}/${from}`), b = units.get(`${p}/${to}`);
      if (a && b) { a.uses.push([b, count]); b.usedBy.push([a, count]); }
    }
  }
  const node = (unit, id) => !id ? null : merged ? `${unit.projectName}::${id}` : id;
  const brief = unit => ({id:unit.key, name:unit.name, kind:unit.kind, group:unit.group, area:`${unit.project}/${unit.area}`, files:unit.files.length, entries:unit.entries.length});
  const linked = list => {
    const rows = list.sort((a, b) => b[1] - a[1]).map(([unit, count]) => ({...brief(unit), areaName:unit.areaInfo.name, count}));
    return {units:rows.filter(r => r.kind !== 'shared').slice(0, SHOWN), shared:rows.filter(r => r.kind === 'shared').slice(0, SHOWN)};
  };

  let places;
  return {
    /** Which domain, screen or page a file belongs to; nothing for shared code. */
    placeOf(path) {
      places ??= new Map([...units.values()].filter(u => u.kind !== 'shared').flatMap(u => {
        const {files} = projects[u.project].features;
        return u.files.map(i => [merged ? `${u.projectName}/${files[i][0]}` : files[i][0], u]);
      }));
      const unit = places.get(path);
      return unit ? {id:unit.key, name:unit.name} : null;
    },
    list() {
      const areas = projects.flatMap(({name, features}, p) => features.areas.map(a => ({id:`${p}/${a.id}`, name:a.name, kind:a.kind, project:name, folder:a.folder})));
      return {areas, units:[...units.values()].map(brief)};
    },
    unit(id) {
      const unit = units.get(id);
      if (!unit) return null;
      const {files} = projects[unit.project].features;
      const file = index => ({path:merged ? `${unit.projectName}/${files[index][0]}` : files[index][0], symbols:files[index][1]});
      const at = entry => entry.file ? (merged ? `${unit.projectName}/${entry.file}` : entry.file) : null;
      return {
        ...brief(unit), areaName:unit.areaInfo.name, areaKind:unit.areaInfo.kind,
        entries:unit.entries.slice(0, SHOWN).map(e => ({id:node(unit, e.id), label:e.label, type:e.type, file:at(e), line:Number(/\d+/.exec(e.line)?.[0]) || null, part:e.part ?? null, also:e.also ?? [], opens:e.opens ?? null})),
        own:unit.files.map(file).sort((a, b) => b.symbols - a.symbols).slice(0, SHOWN), ownCount:unit.files.length,
        common:(unit.also ?? []).map(([index, users]) => ({...file(index), users})).sort((a, b) => a.users - b.users || b.symbols - a.symbols).slice(0, SHOWN), commonCount:unit.also?.length ?? 0,
        tests:unit.tests.map(file).slice(0, SHOWN), testCount:unit.tests.length,
        uses:linked(unit.uses), usedBy:linked(unit.usedBy)
      };
    }
  };
}
