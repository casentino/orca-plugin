// The code of a row, opened under it in a card. Its height is fixed by its line count, so the lines still leave from the right rows.
import type { CardRow, DiffLine } from './../protocol';

/** A bar over the code: where it is in the file, and buttons. */
export const CODE_HEAD = 24;
export const CODE_LINE = 17;
/** Lines seen at once; the rest scroll inside the block. */
export const CODE_SHOWN = 22;
// Padding in the code, and the line above and below the block.
const CODE_PAD = 10;
/** A card with code open is wider, so code lines can be read. */
export const CODE_CARD_WIDTH = 600;

export type CodeView = { file: string; start: number; lines: string[]; more: boolean } | { error: string } | DiffView;
/** What changed in a row against main, or code main had that is gone: its lines, marked. */
export interface DiffView {
  diff: DiffLine[];
  more: boolean;
  /** What the bar over it says. */
  title: string;
  /** A line to open in the editor, when the code is still there. */
  line: number | null;
}
/** Code main had in a card's file, opened under its row at the bottom of the card. */
export const removedKey = (file: string, name: string): string => `removed:${file}:${name}`;
/** Code opened under rows, by row id. */
export type CodeMap = Record<string, CodeView>;

/** How tall an opened block is: an error takes one line. */
export const codeHeight = (view: CodeView | undefined): number =>
  view ? CODE_HEAD + CODE_PAD + ('error' in view ? 1 : Math.max(1, Math.min('diff' in view ? view.diff.length : view.lines.length, CODE_SHOWN))) * CODE_LINE : 0;

/** A card is wider while one of its shown rows has its code open. */
export const widthWith = (rows: CardRow[], code: CodeMap, narrow: number): number => (rows.some((row) => code[row.id]) ? CODE_CARD_WIDTH : narrow);
