// Notes the person put on code. One file per note, in a folder per project, so the studio and an agent
// writing at the same time never lose each other's. Kept outside every project, like saved views.
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';

export const MAX_NOTE = 4000;
const hash = (value, size) => createHash('sha256').update(String(value)).digest('hex').slice(0, size);
const KEY = /^([0-9a-f]{16})\/([0-9a-f]{24})$/;
export const noteKey = (root, id) => `${hash(root, 16)}/${hash(id, 24)}`;

/** Every note on one project's code: `{key, root, id, label, file, line, text, updatedAt}`. */
export async function readNotes(folder, root) {
  const dir = path.join(folder, hash(root, 16)), list = [];
  for (const name of await readdir(dir).catch(() => [])) {
    if (!/^[0-9a-f]{24}\.json$/.test(name)) continue;
    try {
      const note = JSON.parse(await readFile(path.join(dir, name), 'utf8'));
      if (note?.v === 1 && note.root === root && typeof note.text === 'string') list.push({...note, key:`${hash(root, 16)}/${name.slice(0, -5)}`});
    } catch { /* half written or not ours */ }
  }
  return list.sort((a, b) => a.updatedAt - b.updatedAt);
}

/** Writes or, with no text, removes the note on `id`. */
export async function writeNote(folder, {root, id, label = null, file = null, line = null, text}) {
  const key = noteKey(root, id), clean = String(text ?? '').trim().slice(0, MAX_NOTE);
  if (!clean) return removeNote(folder, key);
  const target = path.join(folder, `${key}.json`), part = `${target}.${randomUUID()}`;
  await mkdir(path.dirname(target), {recursive:true, mode:0o700});
  await writeFile(part, JSON.stringify({v:1, root, id:String(id), label, file, line, text:clean, updatedAt:Date.now()}) + '\n', {mode:0o600, flag:'wx'});
  await rename(part, target);
  return true;
}

export async function removeNote(folder, key) {
  if (!KEY.test(String(key))) return false;
  await rm(path.join(folder, `${key}.json`), {force:true});
  return true;
}
