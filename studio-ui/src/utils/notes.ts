// Notes on code, as the drawings show them: a strip under the card's head or under a row, which pushes what is below it down.

/** A note strip: two lines of text. The CSS keeps it exactly this tall, so lines still leave from the right row. */
export const NOTE_HEIGHT = 36;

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

/** The middle of each row from the top of its card, with `strips(id)` strips (a comment, a note) under each row and `fileStrips` under the head. `below(id)` is anything else under a row, in pixels: its opened code. */
export function rowMiddles(ids: string[], fileStrips: number, strips: (id: string) => number, head: number, row: number, below: (id: string) => number = () => 0): number[] {
  let y = head + fileStrips * NOTE_HEIGHT;
  return ids.map((id) => {
    const middle = y + row / 2;
    y += row + strips(id) * NOTE_HEIGHT + below(id);
    return middle;
  });
}

/** How much taller the strips make a card. */
export const notesHeight = (ids: string[], fileStrips: number, strips: (id: string) => number): number =>
  (fileStrips + ids.reduce((sum, id) => sum + strips(id), 0)) * NOTE_HEIGHT;

/** Comments read from the source, by node id. */
export type CommentMap = Record<string, string>;
