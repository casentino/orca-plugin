// The agent a question was last sent to, so the answer window can follow its terminal.
// Menus all over the studio send questions; one window shows the answer.

export interface AskedAgent {
  terminalId: string;
  agent: string;
  label: string;
  workspaceId?: string;
  sentAt: number;
}

type Listener = (asked: AskedAgent | null) => void;

let current: AskedAgent | null = null;
const listeners = new Set<Listener>();

export function showAnswer(asked: Omit<AskedAgent, 'sentAt'>): void {
  current = { ...asked, sentAt: Date.now() };
  for (const listener of listeners) listener(current);
}

export function closeAnswer(): void {
  current = null;
  for (const listener of listeners) listener(null);
}

export function onAnswer(listener: Listener): () => void {
  listeners.add(listener);
  listener(current);
  return () => listeners.delete(listener);
}

/**
 * The newest lines worth showing, at most `max`: no blank tail, and not the agent's own input box, which a
 * full-width rule opens a few lines from the end.
 */
export function answerLines(lines: string[], max = 200): string[] {
  let end = lines.length;
  while (end > 0 && !lines[end - 1].trim()) end -= 1;
  // Claude Code draws its box, then a status bar that can run past ten lines.
  for (let i = Math.max(0, end - 30); i < end; i += 1) {
    const line = lines[i].trim();
    if (line.length >= 40 && /^[─━═]+$/.test(line)) {
      end = i;
      break;
    }
  }
  while (end > 0 && !lines[end - 1].trim()) end -= 1;
  return lines.slice(Math.max(0, end - max), end);
}

/** One piece of the answer as the window shows it. */
export type AnswerBlock =
  | { kind: 'text'; indent: number; marker: string; text: string }
  | { kind: 'pre'; text: string }
  | { kind: 'gap' };

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
// A drawn table or box keeps its columns only in a fixed-width font.
const DRAWN = /[│┃┆┊║┌┐└┘├┤┬┴┼╭╮╰╯╔╗╚╝╠╣╦╩╬]/;
const RULE = /^[\s─━═\-_]+$/;
const MARKER = /^((?:[-*•◦▪▸⏺●⎿]|\d{1,3}[.)])\s+)/;

/** Columns a terminal gives the text: Korean, CJK and emoji take two. */
export function displayWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    const wide =
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe30 && code <= 0xfe4f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      (code >= 0x1f300 && code <= 0x1faff) ||
      (code >= 0x20000 && code <= 0x3fffd);
    width += wide ? 2 : 1;
  }
  return width;
}

/**
 * Turns terminal lines back into paragraphs. The terminal breaks a long sentence where its window ends and
 * indents the rest; a line that filled the terminal and is followed by a line indented at least as deep
 * (and not starting a new item) is the same sentence, so the two are joined. Tables and boxes stay as drawn.
 */
export function answerBlocks(lines: string[]): AnswerBlock[] {
  const clean = lines.map((line) => line.replace(ANSI, '').replace(/\t/g, '    ').replace(/\s+$/, ''));
  const width = clean.reduce((max, line) => Math.max(max, displayWidth(line)), 0);
  // Below this the lines are too few or too short to tell a wrapped line from a short one.
  const unwrap = width >= 60;
  const blocks: AnswerBlock[] = [];
  let open: { block: Extract<AnswerBlock, { kind: 'text' }>; deep: number; last: number; tail: number } | null = null;

  for (const line of clean) {
    if (!line.trim()) {
      open = null;
      if (blocks.length && blocks[blocks.length - 1].kind !== 'gap') blocks.push({ kind: 'gap' });
      continue;
    }
    if (DRAWN.test(line) || RULE.test(line)) {
      open = null;
      // A lone rule is the agent's own frame, not part of the answer.
      if (RULE.test(line) && !DRAWN.test(line)) continue;
      const prev = blocks[blocks.length - 1];
      if (prev?.kind === 'pre') prev.text += `\n${line}`;
      else blocks.push({ kind: 'pre', text: line });
      continue;
    }
    const indent = line.length - line.trimStart().length;
    const rest = line.slice(indent);
    const marker = MARKER.exec(rest)?.[1] ?? '';
    const lineWidth = displayWidth(line);
    const tail = displayWidth(rest.slice(rest.lastIndexOf(' ') + 1));
    if (open && unwrap && !marker && indent >= open.deep) {
      const head = displayWidth(rest.split(' ')[0]);
      if (open.last + 1 + head > width) {
        // The terminal breaks inside a word only when the word is longer than a line; otherwise at a space.
        open.block.text += (open.tail + head > width ? '' : ' ') + rest;
        open.last = lineWidth;
        open.tail = tail;
        continue;
      }
    }
    const block = { kind: 'text' as const, indent, marker: marker.trim(), text: rest.slice(marker.length) };
    blocks.push(block);
    open = { block, deep: marker ? indent + displayWidth(marker) : indent, last: lineWidth, tail };
  }

  while (blocks.length && blocks[blocks.length - 1].kind === 'gap') blocks.pop();
  while (blocks.length && blocks[0].kind === 'gap') blocks.shift();
  const texts = blocks.filter((b): b is Extract<AnswerBlock, { kind: 'text' }> => b.kind === 'text');
  const least = texts.length ? Math.min(...texts.map((b) => b.indent)) : 0;
  for (const b of texts) b.indent -= least;
  return blocks;
}
