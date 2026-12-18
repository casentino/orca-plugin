// Views the person saved: what was on screen, to open again, and the same as text to read anywhere.
// All in one folder outside every project, each naming the projects it was saved from.
import {randomUUID} from 'node:crypto';
import {mkdir,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';

const ID = /^[\w-]{8,64}$/;
export const newSavedId = () => randomUUID();
const valid = id => ID.test(String(id));

async function put(file, text) {
  const part = `${file}.${randomUUID()}`;
  await writeFile(part, text, {mode:0o600, flag:'wx'});
  await rename(part, file);
}

/** Entries without their view, newest first. */
export async function listSaved(folder) {
  const list = [];
  for (const name of await readdir(folder).catch(() => [])) {
    if (!name.endsWith('.json') || !valid(name.slice(0, -5))) continue;
    try {
      const entry = JSON.parse(await readFile(path.join(folder, name), 'utf8'));
      if (entry?.v === 1) list.push({id:entry.id, name:entry.name, memo:entry.memo, lens:entry.lens, createdAt:entry.createdAt, updatedAt:entry.updatedAt,
        project:entry.project, projectName:entry.projectName, roots:entry.roots});
    } catch { /* half written or not ours */ }
  }
  return list.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function readSaved(folder, id) {
  if (!valid(id)) return null;
  try {
    const entry = JSON.parse(await readFile(path.join(folder, `${id}.json`), 'utf8'));
    if (entry?.v !== 1) return null;
    const markdown = await readFile(path.join(folder, `${id}.md`), 'utf8').catch(() => '');
    return {entry, markdown};
  } catch { return null; }
}

export async function writeSaved(folder, entry, markdown) {
  if (!valid(entry.id)) throw Error('Invalid saved view id');
  await mkdir(folder, {recursive:true, mode:0o700});
  await put(path.join(folder, `${entry.id}.md`), markdown);
  await put(path.join(folder, `${entry.id}.json`), JSON.stringify({v:1, ...entry}) + '\n');
}

export async function removeSaved(folder, id) {
  if (!valid(id)) return false;
  const file = path.join(folder, `${id}.json`);
  try { await readFile(file); } catch { return false; }
  await rm(file, {force:true});
  await rm(path.join(folder, `${id}.md`), {force:true});
  return true;
}
