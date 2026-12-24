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
