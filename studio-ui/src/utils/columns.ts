// Which column of the call drawing a card stands in.
import type { FileCard } from './../protocol';
/** Columns from left to right when cards stand by layer; a file of no known layer goes in the middle. */
const COLUMN: Record<string, number> = {
  화면: 0, '화면 조각': 1, 상태: 2, 훅: 2, 'API 호출': 3, 처리: 4, 형식: 5, 유스케이스: 6, 서비스: 6, 작업: 6, 저장소: 7, 모델: 8, 'DB 테이블': 9
};
const MIDDLE = 5;
/** Which column a card stands in: tables always last; the rest by layer when asked, else all together. */
export const columnOf = (card: FileCard, byLayer: boolean): number =>
  card.tables ? COLUMN['DB 테이블'] : byLayer ? (card.layer ? COLUMN[card.layer] ?? MIDDLE : MIDDLE) : 0;

/** The column of every card. By layer, a card of no known layer stands by the cards it is joined to:
 * in the column of its last caller, or else of the first card it calls, so no line has to run back left for it. */
export function columnsOf(cards: FileCard[], links: Array<{ fromFile: string; toFile: string }>, byLayer: boolean): Map<string, number> {
  const column = new Map(cards.map((card) => [card.file, columnOf(card, byLayer)]));
  if (!byLayer) return column;
  const unsure = new Set(cards.filter((card) => !card.tables && !(card.layer && card.layer in COLUMN)).map((card) => card.file));
  for (let moved = true; moved && unsure.size; ) {
    moved = false;
    for (const file of unsure) {
      const sure = (other: string) => other !== file && !unsure.has(other) && column.has(other);
      const callers = links.filter((link) => link.toFile === file && sure(link.fromFile)).map((link) => column.get(link.fromFile)!);
      const called = links.filter((link) => link.fromFile === file && sure(link.toFile)).map((link) => column.get(link.toFile)!);
      if (!callers.length && !called.length) continue;
      // Before the tables, which keep the last column to themselves.
      column.set(file, Math.min(callers.length ? Math.max(...callers) : Math.min(...called), COLUMN['모델']));
      unsure.delete(file);
      moved = true;
    }
  }
  return column;
}
