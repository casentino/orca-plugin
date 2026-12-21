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

/** The newest lines worth showing: no blank tail, at most `max`. */
export function answerLines(lines: string[], max = 200): string[] {
  let end = lines.length;
  while (end > 0 && !lines[end - 1].trim()) end -= 1;
  return lines.slice(Math.max(0, end - max), end);
}
