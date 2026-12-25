// How much text fits a width when there is no font to measure with, as in an SVG file. No package imports, so the plugin tests can load it.
// Hangul, kana, CJK and full-width forms take a whole em; the rest about six tenths of one, a little more than most fonts give them.
const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;
const glyph = (c: string, size: number): number => (WIDE.test(c) ? size : size * 0.62);
/** About how wide a text is drawn at a font size. */
export const fitWidth = (text: string, size: number): number => [...text].reduce((sum, c) => sum + glyph(c, size), 0);
/** The text cut to fit `room` pixels at a font size, with an ellipsis where it was cut; the SVG has no fonts to measure with. */
export function fitText(text: string, room: number, size: number): string {
  let used = 0;
  const chars = [...text];
  for (let i = 0; i < chars.length; i++) {
    used += glyph(chars[i], size);
    if (used > room) {
      let kept = i;
      let width = used - glyph(chars[i], size) + size * 0.62;
      while (kept > 0 && width > room) width -= glyph(chars[--kept], size);
      return `${chars.slice(0, kept).join('')}…`;
    }
  }
  return text;
}
/** The text broken into the lines it takes in `room` pixels at a font size: at its own line breaks, at spaces, and between
 * wide letters (a browser breaks Hangul and CJK anywhere); a word wider than the room is broken where it runs out.
 * `measure` gives a text's width: the real font's where there is one to measure, else the estimate above. */
export function wrapText(text: string, room: number, size: number, measure: (text: string, size: number) => number = fitWidth): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    let used = 0;
    for (const token of paragraph.match(/\s+|[^\s]/gu)?.reduce<string[]>((all, c) => {
      const last = all.at(-1);
      // Letters that are not wide stay together as one word; wide ones and spaces stand alone.
      if (last !== undefined && !WIDE.test(c) && !/\s/.test(c) && !/\s/.test(last) && !WIDE.test(last.at(-1)!)) all[all.length - 1] = last + c;
      else all.push(c);
      return all;
    }, []) ?? []) {
      const width = measure(token, size);
      if (used + width <= room) {
        line += token;
        used += width;
        continue;
      }
      if (/^\s+$/.test(token)) continue;
      if (line.trim()) lines.push(line.trimEnd());
      line = '';
      used = 0;
      for (const c of token) {
        const w = measure(c, size);
        if (used + w > room && line) {
          lines.push(line);
          line = '';
          used = 0;
        }
        line += c;
        used += w;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}
