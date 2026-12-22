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
