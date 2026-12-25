import type { Edge } from '@xyflow/react';
import type { RepoBox } from './repos.js';
import { roundedPath, type Point } from './route.js';
import type { MainChanges } from './../protocol';
import { COLUMN_HEIGHT, FEW_COLUMNS, HEAD_HEIGHT, MORE, ROW_HEIGHT, columnsShown, columnsTop, fileNodeOf, layerColor, middlesOf, ownerOf, removedOf, removedTop, rowText, rowsOf, widthOf, type CardNode } from './cardLayout.js';
import { fitText, fitWidth } from './fitText.js';
import { NOTE_FONT, NOTE_LINE, commentKey, noteKey, noteLines, noteRoom, stripHeight, type CommentMap, type Folded, type NoteMap } from './notes.js';
import { CODE_HEAD, CODE_LINE, CODE_SHOWN, codeHeight, removedKey, type CodeMap } from './codeView.js';

const escapeXml = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

export function serializeCardsToSvg(nodes: CardNode[], edges: Edge[], boxes: RepoBox[] = [], notes: NoteMap = {}, comments: CommentMap = {}, code: CodeMap = {}, changes: MainChanges | null = null, folded: Folded = new Set()): string {
  const pad = 40;
  const wide = (n: CardNode): number => widthOf(n.data.card, n.data.open, code, changes);
  const left = Math.min(...nodes.map((n) => n.position.x), ...boxes.map((b) => b.x)) - pad;
  const top = Math.min(...nodes.map((n) => n.position.y), ...boxes.map((b) => b.y)) - pad;
  const width = Math.max(...nodes.map((n) => n.position.x + wide(n)), ...boxes.map((b) => b.x + b.width)) + pad - left;
  const height = Math.max(...nodes.map((n) => n.position.y + (n.height ?? 0)), ...boxes.map((b) => b.y + b.height)) + pad - top;
  const repos = boxes.map((b) => `<g transform="translate(${b.x} ${b.y})"><rect width="${b.width}" height="${b.height}" rx="12" fill="#eef2ff" fill-opacity="0.55" stroke="#a5b4fc" stroke-dasharray="6 4" /><text x="14" y="22" font-family="sans-serif" font-size="13" font-weight="700" fill="#4338ca">${escapeXml(fitText(b.label ?? b.repo, b.width - 28, 13))}</text></g>`);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const rowY = (n: CardNode, handle: string): number => {
    const id = handle.slice(handle.indexOf(':') + 1);
    return n.position.y + (middlesOf(n.data.card, n.data.open, notes, comments, code, changes, folded).get(id) ?? HEAD_HEIGHT + ROW_HEIGHT / 2);
  };
  const lines = edges.map((e) => {
    const from = byId.get(e.source);
    const to = byId.get(e.target);
    if (!from || !to) return '';
    const beside = e.type === 'beside';
    const x1 = from.position.x + wide(from);
    const y1 = rowY(from, e.sourceHandle ?? '');
    const x2 = beside ? x1 : to.position.x;
    const y2 = rowY(to, e.targetHandle ?? '');
    const bend = beside ? 24 : Math.max(40, Math.abs(x2 - x1) / 2);
    const dash = e.style?.strokeDasharray ? ' stroke-dasharray="5 4"' : '';
    // A line routed around the cards is drawn as it is on screen.
    const points = (e.data as { points?: Point[] } | undefined)?.points;
    return `<path d="${points ? roundedPath(points) : `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${beside ? x2 + bend : x2 - bend} ${y2}, ${x2} ${y2}`}" fill="none" stroke="${dash ? '#d97706' : '#64748b'}" stroke-width="1.4"${dash}${beside ? '' : ' marker-end="url(#a)"'} />`;
  });
  const cards = nodes.map((n, index) => {
    const { card, open } = n.data;
    const parts = card.file.split('/');
    const name = parts.pop() ?? card.file;
    const color = layerColor(card.layer);
    const middles = middlesOf(card, open, notes, comments, code, changes, folded);
    const width = wide(n);
    // All its lines, or the first two when it was folded, the second ending where the text was cut.
    const strip = (top: number, text: string, shut: boolean, comment = false) => {
      const all = noteLines(text, width);
      const shown = shut && all.length > 2 ? [all[0], fitText(`${all[1]}…`, noteRoom(width), NOTE_FONT).replace(/…?…$/, '…')] : all;
      const lines = shown.map((line, i) => `<tspan x="14" y="${top + 4 + NOTE_FONT + i * NOTE_LINE}">${escapeXml(line)}</tspan>`).join('');
      return `<rect x="6" y="${top + 2}" width="${width - 12}" height="${stripHeight(text, width, shut) - 4}" rx="4" fill="${comment ? '#f1f5f9' : '#fef3c7'}" /><text font-family="sans-serif" font-size="${NOTE_FONT}" fill="${comment ? '#475569' : '#78350f'}" xml:space="preserve">${lines}</text>`;
    };
    // Under a head or row: its comment, then its note.
    // Opened code: the lines seen on screen, cut at the card's edge.
    const codeOf = (top: number, id: string) => {
      const view = code[id];
      if (!view) return '';
      const at = (i: number) => top + CODE_HEAD + 4 + (i + 1) * CODE_LINE - 5;
      const fit = (line: string) => escapeXml(fitText(line, width - 24, 10.5));
      if ('diff' in view) {
        // A change against main: added lines green, removed lines red, each with its sign.
        const text = view.diff.slice(0, CODE_SHOWN).map(([kind, old, now, line], i) =>
          `${kind === '+' || kind === '-' ? `<rect x="0" y="${at(i) - 12}" width="${width}" height="${CODE_LINE}" fill="${kind === '+' ? '#dcfce7' : '#fee2e2'}" />` : ''}<text x="12" y="${at(i)}" font-family="monospace" font-size="10.5" fill="#0f172a" xml:space="preserve">${fit(kind === '…' ? '   ⋯' : `${String((kind === '-' ? old : now) ?? '').padStart(4)} ${kind} ${line}`)}</text>`);
        return `<rect x="0" y="${top}" width="${width}" height="${codeHeight(view)}" fill="#f1f5f9" /><text x="12" y="${top + 16}" font-family="sans-serif" font-size="10" fill="#64748b">${escapeXml(fitText(view.title, width - 24, 10))}</text>${text.join('')}`;
      }
      const lines = 'error' in view ? [view.error] : view.lines.slice(0, CODE_SHOWN);
      const first = 'error' in view ? null : view.start;
      const text = lines.map((line, i) => `<text x="12" y="${at(i)}" font-family="monospace" font-size="10.5" fill="#0f172a" xml:space="preserve">${fit(`${first === null ? '' : `${String(first + i).padStart(4)}  `}${line}`)}</text>`);
      return `<rect x="0" y="${top}" width="${width}" height="${codeHeight(view)}" fill="#f1f5f9" /><text x="12" y="${top + 16}" font-family="sans-serif" font-size="10" fill="#64748b">${first === null ? '' : `${first}–${first + lines.length - 1}번째 줄`}</text>${text.join('')}`;
    };
    const under = (top: number, id: string) => {
      const said = comments[id], shut = folded.has(commentKey(id)), y = top + codeHeight(code[id]);
      return codeOf(top, id) + (said ? strip(y, said, shut, true) : '') + (notes[id] ? strip(y + (said ? stripHeight(said, width, shut) : 0), notes[id].text, folded.has(noteKey(id))) : '');
    };
    const own = fileNodeOf(card);
    const rows = rowsOf(card, open).map((row) => {
      const { method, text } = rowText(row, ownerOf(card));
      const middle = middles.get(row.id) ?? 0;
      const change = changes?.nodes[row.id];
      const mark = change ? `<text x="${width - 12}" y="${middle + 4}" text-anchor="end" font-family="sans-serif" font-size="10" font-weight="600" fill="${change.status === 'added' ? '#15803d' : '#b45309'}">${change.status === 'added' ? '새 코드' : `+${change.added} −${change.removed}`}</text>` : '';
      return `<text x="12" y="${middle + 4}" font-family="monospace" font-size="11" fill="#0f172a">${escapeXml(fitText(`${method ? `${method} ` : ''}${text}`, width - 24 - (change ? 70 : 0), 11))}</text>${mark}${under(middle + ROW_HEIGHT / 2, row.id)}`;
    });
    if (own) rows.unshift(under(HEAD_HEIGHT, own));
    // A table's columns, under its rows and the line that opens the rest.
    const below = columnsTop(card, open, notes, comments, code, changes, folded);
    const columns = (card.columns ?? []).slice(0, columnsShown(card, open)).map((column, i) =>
      `<text x="12" y="${below + 3 + (i + 1) * COLUMN_HEIGHT - 5}" font-family="monospace" font-size="10.5" fill="#0f172a">${escapeXml(fitText(`${column.pk ? 'PK ' : column.ref ? 'FK ' : '   '}${column.name}  ${column.ref ? `→ ${column.ref}` : column.type}`, width - 24, 10.5))}</text>`);
    if ((card.columnCount ?? 0) > FEW_COLUMNS && !open) columns.push(`<text x="12" y="${below + 3 + (columns.length + 1) * COLUMN_HEIGHT - 5}" font-family="sans-serif" font-size="10" fill="#64748b">+ 컬럼 ${(card.columnCount ?? 0) - FEW_COLUMNS}개</text>`);
    // Code main had that this file lost, at the bottom of the card.
    let gone = removedTop(card, open, notes, comments, code, changes, folded);
    const removed = removedOf(card, changes).map((r) => {
      const y = gone;
      gone += ROW_HEIGHT + codeHeight(code[removedKey(card.file, r.name)]);
      return `<text x="12" y="${y + ROW_HEIGHT / 2 + 4}" font-family="monospace" font-size="11" fill="#b91c1c" text-decoration="line-through">${escapeXml(fitText(`삭제 ${r.name}`, width - 24, 11))}</text>${codeOf(y + ROW_HEIGHT, removedKey(card.file, r.name))}`;
    });
    const status = changes?.files[card.file]?.status;
    const badge = status ? `<text x="${width - 12}" y="35" text-anchor="end" font-family="sans-serif" font-size="10" font-weight="600" fill="${status === 'added' ? '#15803d' : '#b45309'}">${status === 'added' ? '새 파일' : status === 'renamed' ? '옮김' : '바뀜'}</text>` : '';
    const more = card.more.length && !open ? `<text x="12" y="${(middles.get(MORE) ?? 0) + 4}" font-family="sans-serif" font-size="11" fill="#64748b">+ ${card.more.length}개</text>` : '';
    return `<g transform="translate(${n.position.x} ${n.position.y})"><rect width="${width}" height="${n.height ?? 0}" rx="8" fill="#ffffff" stroke="${card.focus ? '#0284c7' : '#cbd5e1'}" stroke-width="${card.focus ? 2 : 1}" /><clipPath id="k${index}"><rect width="${width}" height="${n.height ?? 0}" rx="8" /></clipPath><g clip-path="url(#k${index})"><rect width="${width}" height="3" fill="${color}" /><text x="12" y="20" font-family="sans-serif" font-size="12" font-weight="600" fill="#0f172a">${escapeXml(fitText(name, width - 24 - (card.layer ? fitWidth(card.layer, 10) + 8 : 0), 12))}</text><text x="12" y="35" font-family="sans-serif" font-size="10" fill="#64748b">${escapeXml(fitText([ownerOf(card), parts.slice(-2).join('/')].filter(Boolean).join(' · '), width - 24 - (status ? 40 : 0), 10))}</text><text x="${width - 12}" y="20" text-anchor="end" font-family="sans-serif" font-size="10" fill="${color}">${escapeXml(card.layer ?? '')}</text>${badge}${rows.join('')}${more}${removed.join('')}${columns.join('')}</g></g>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${left} ${top} ${width} ${height}"><defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" /></marker></defs><rect x="${left}" y="${top}" width="${width}" height="${height}" fill="#f8fafc" />${repos.join('')}${lines.join('')}${cards.join('')}</svg>`;
}
