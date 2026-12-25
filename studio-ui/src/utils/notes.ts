// Notes on code, as the drawings show them: a strip under the card's head or under a row, which pushes what is below it down.
import { fitWidth, wrapText } from './fitText.js';

/** A folded strip: two lines of text. The card sets each strip's height, so lines still leave from the right row. */
export const NOTE_HEIGHT = 36;
export const NOTE_LINE = 14;
const NOTE_PAD = 8;
export const NOTE_FONT = 11;
/** The room a strip's text has on a card `width` wide: its padding, its icon, the fold button and the card's border taken off. */
export const noteRoom = (width: number): number => width - 62;
/** In the window, text is measured in the font it is drawn in, so a strip is as tall as its text; with no window (the SVG
 * the MCP server writes) the estimate stands. Widths are kept, since every layout asks for the same words again. */
let context: CanvasRenderingContext2D | null | undefined;
const widths = new Map<string, number>();
function screenWidth(text: string, size: number): number {
  if (context === undefined) {
    context = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    const root = typeof document === 'undefined' ? null : document.getElementById('root') ?? document.body;
    if (context && root) context.font = `${NOTE_FONT}px ${getComputedStyle(root).fontFamily}`;
  }
  if (!context || size !== NOTE_FONT) return fitWidth(text, size);
  let width = widths.get(text);
  if (width === undefined) {
    if (widths.size > 20000) widths.clear();
    width = context.measureText(text).width;
    widths.set(text, width);
  }
  return width;
}
/** The lines a strip's text takes on a card `width` wide. */
export const noteLines = (text: string, width: number): string[] => wrapText(text, noteRoom(width), NOTE_FONT, screenWidth);
/** A strip shows all its text unless it was folded; a folded one, or one of two lines or fewer, is two lines tall. */
export const stripHeight = (text: string, width: number, folded: boolean): number =>
  folded ? NOTE_HEIGHT : Math.max(NOTE_HEIGHT, noteLines(text, width).length * NOTE_LINE + NOTE_PAD);
/** Whether a strip has more than its two folded lines, and so a button to fold it. */
export const foldable = (text: string, width: number): boolean => noteLines(text, width).length > 2;
/** Which strips are folded: `comment:<id>` and `note:<id>`. */
export type Folded = ReadonlySet<string>;
export const commentKey = (id: string): string => `comment:${id}`;
export const noteKey = (id: string): string => `note:${id}`;

export type NoteMap = Record<string, { text: string; updatedAt: number }>;
export interface OrphanNote {
  key: string;
  root: string;
  project: string;
  id: string;
  label: string | null;
  file: string | null;
  line: number | null;
  text: string;
  updatedAt: number;
}

/** The middle of each row from the top of its card, with `strips(id)` pixels of strips (a comment, a note) under each row and `fileStrips` under the head. `below(id)` is anything else under a row, in pixels: its opened code. */
export function rowMiddles(ids: string[], fileStrips: number, strips: (id: string) => number, head: number, row: number, below: (id: string) => number = () => 0): number[] {
  let y = head + fileStrips;
  return ids.map((id) => {
    const middle = y + row / 2;
    y += row + strips(id) + below(id);
    return middle;
  });
}

/** How much taller the strips make a card, in pixels. */
export const notesHeight = (ids: string[], fileStrips: number, strips: (id: string) => number): number =>
  fileStrips + ids.reduce((sum, id) => sum + strips(id), 0);

/** Comments read from the source, by node id. */
export type CommentMap = Record<string, string>;
