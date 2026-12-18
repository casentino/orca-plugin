// The 저장 tab's list: which saved views the words and the project filter leave, and which one is shown.
import type { SavedViewInfo } from '../protocol';

/** A project is a folder or a merged id; a folder also finds the merged views that include it. */
export function filterSaved(list: SavedViewInfo[], query: string, project: string): SavedViewInfo[] {
  const words = query.trim().toLowerCase();
  return list.filter(
    (e) =>
      (!project || e.project === project || (!project.startsWith('merged:') && (e.roots ?? []).includes(project))) &&
      (!words || `${e.name}\n${e.memo}`.toLowerCase().includes(words))
  );
}

/** Only ever one the list shows, so nothing hidden can be opened or removed by mistake. */
export function pickSaved(shown: SavedViewInfo[], chosen: string | null): SavedViewInfo | null {
  return shown.find((e) => e.id === chosen) ?? shown[0] ?? null;
}
