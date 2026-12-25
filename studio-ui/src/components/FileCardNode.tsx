// Written for this plugin: one file in the call drawing, with a connection point on every row.
import { BaseEdge, Handle, Position, getBezierPath, type EdgeProps, type NodeProps } from '@xyflow/react';
import { ArrowLeft, ArrowRight, Braces, ChevronUp, FileCode2, LocateFixed, StickyNote } from 'lucide-react';
import { FEW_COLUMNS, MORE, columnsShown, fileNodeOf, layerColor, ownerOf, removedOf, rowText, rowsOf, widthOf, type FileCardData } from '../utils/cardLayout.js';
import { codeHeight, removedKey, type CodeView } from '../utils/codeView.js';
import type { NodeChange } from './../protocol';
import { CommentStrip, NoteStrip } from './NoteEditor.js';
import { commentKey, foldable, noteKey, stripHeight } from '../utils/notes.js';
import { roundedPath, type Point } from '../utils/route.js';

const Ends = ({ id, file, ends }: { id: string; file: string; ends: Set<string> }) => (
  <>
    <Handle type="target" id={`in:${id}`} position={Position.Left} isConnectable={false} className={ends.has(`${file}|in:${id}`) ? '' : 'gs-end-unused'} />
    <Handle type="source" id={`out:${id}`} position={Position.Right} isConnectable={false} className={ends.has(`${file}|out:${id}`) || ends.has(`${file}|beside:${id}`) ? '' : 'gs-end-unused'} />
    <Handle type="target" id={`beside:${id}`} position={Position.Right} isConnectable={false} className="gs-end-unused" />
  </>
);

const DIFF_CLASS: Record<string, string> = { '+': ' gs-diff-line--add', '-': ' gs-diff-line--del', '…': ' gs-diff-line--gap' };

/** The code of a row, under it: where it is, then its lines, which scroll inside when there are many. A change against main marks its lines. */
function CodeBlock({ view, onOpen, onClose }: { view: CodeView; onOpen: (line: number) => void; onClose: () => void }) {
  const line = 'error' in view ? null : 'diff' in view ? view.line : view.start;
  return (
    <div className={`gs-code nodrag nopan${'diff' in view ? ' gs-code--diff' : ''}`} style={{ blockSize: codeHeight(view) }}>
      <div className="gs-code-head">
        <span>{'error' in view ? '코드를 읽지 못했습니다' : 'diff' in view ? `${view.title}${view.more ? ' · 앞부분만' : ''}` : `${view.start}–${view.start + view.lines.length - 1}번째 줄${view.more ? ' · 앞부분만' : ''}`}</span>
        {line !== null && (
          <button type="button" className="gs-mini-btn" data-tip="편집기에서 이 줄을 엽니다." onClick={() => onOpen(line)}>
            <FileCode2 size={11} aria-hidden="true" /> 편집기
          </button>
        )}
        <button type="button" className="gs-mini-btn" data-tip="코드를 접습니다." aria-label="코드 접기" onClick={onClose}>
          <ChevronUp size={11} aria-hidden="true" />
        </button>
      </div>
      {/* Wheel scrolls the code, not the drawing. */}
      <pre className="gs-code-body nowheel">
        {'error' in view ? (
          <span className="gs-code-error">{view.error}</span>
        ) : 'diff' in view ? (
          view.diff.map(([kind, old, now, text], i) => (
            <span key={i} className={`gs-code-line gs-diff-line${DIFF_CLASS[kind] ?? ''}`}>
              <i>{kind === '…' ? '' : kind === '-' ? old : now}</i>
              <b>{kind === '…' ? '⋯' : kind}</b>
              {kind === '…' ? '' : text || ' '}
            </span>
          ))
        ) : (
          view.lines.map((text, i) => (
            <span key={i} className="gs-code-line">
              <i>{view.start + i}</i>
              {text || ' '}
            </span>
          ))
        )}
      </pre>
    </div>
  );
}

/** How a row differs from main, as a button that opens the changed lines. */
function DiffBadge({ change, open, onToggle }: { change: NodeChange; open: boolean; onToggle: () => void }) {
  const added = change.status === 'added';
  return (
    <button
      type="button"
      className={`gs-diff-badge nodrag gs-diff-badge--${change.status}${open ? ' gs-diff-badge--on' : ''}`}
      data-tip={`${added ? 'main에 없던 코드입니다.' : 'main과 다릅니다.'} ${change.added}줄 추가${change.removed ? `, ${change.removed}줄 삭제` : ''}.\n${open ? '바뀐 줄을 접습니다.' : '눌러서 바뀐 줄을 카드 안에서 봅니다.'}`}
      aria-expanded={open}
      onClick={onToggle}
    >
      {added ? '새 코드' : `+${change.added} −${change.removed}`}
    </button>
  );
}

const FILE_STATUS = { added: ['새 파일', 'main에 없던 파일입니다.'], modified: ['바뀜', 'main과 다른 파일입니다.'], renamed: ['옮김', 'main에서 이름이나 자리가 바뀐 파일입니다.'] } as const;

export function FileCardNode({ data }: NodeProps) {
  const { card, open, ends, lit, onHover, onPick, onCenter, onOpenEditor, onToggleRows, onFurther, notes, comments, folded, onToggleFold, onEditNote, code, onToggleCode, changes, onToggleDiff, onToggleRemoved } = data as FileCardData;
  const fileChange = changes?.files[card.file] ?? null;
  const removed = removedOf(card, changes);
  const own = fileNodeOf(card);
  const edit = (id: string, label: string) => (e: React.MouseEvent) => onEditNote(id, label, { x: e.clientX, y: e.clientY });
  const parts = card.file.split('/');
  // A table's card is no file: `DB/<database>/<table>`, or `DB/<table>` when its database is not known.
  const name = card.tables ? (parts.at(-1) ?? card.file) : parts.pop() ?? card.file;
  const database = card.database ?? (card.tables && parts.length > 2 ? parts[1] : null);
  const color = layerColor(card.layer);
  const owner = ownerOf(card);
  const faded = lit && ![...card.rows, ...card.more].some((row) => lit.has(row.id));
  const width = widthOf(card, open, code, changes);
  // A row's or the file's comment, then its note: each as tall as the layout made it, with a fold button when it is long.
  const fold = (key: string, text: string) => {
    const shut = folded.has(key);
    return { height: stripHeight(text, width, shut), folded: shut, onToggleFold: foldable(text, width) ? () => onToggleFold(key) : undefined };
  };
  const strips = (id: string, label: string) => (
    <>
      {comments[id] && <CommentStrip text={comments[id]} {...fold(commentKey(id), comments[id])} />}
      {notes[id] && <NoteStrip className={id === own ? 'gs-note-strip--file' : undefined} text={notes[id].text} onEdit={edit(id, label)} {...fold(noteKey(id), notes[id].text)} />}
    </>
  );
  return (
    <div className={`gs-file-card${card.focus ? ' gs-file-card--focus' : ''}${faded ? ' gs-file-card--faded' : ''}${fileChange ? ` gs-file-card--${fileChange.status}` : ''}`} style={{ borderBlockStartColor: color, inlineSize: width }}>
      <div className="gs-file-card-head" data-tip={card.tables ? `테이블 ${name}${database ? ` · DB ${database}` : ''}\n${card.columnsFrom === 'db' ? '컬럼은 DB에서 읽었습니다.' : card.columnsFrom === 'code' ? '컬럼은 코드의 모델에서 읽었습니다. 실제 DB와 다를 수 있습니다.' : '컬럼을 알 수 없습니다. 모델이 프로젝트 밖에 있으면 DB 구조를 읽으면(db_schema) 보입니다.'}` : card.file}>
        <div className="gs-file-card-name">
          <strong>{name}</strong>
          <span>
            {card.group && <b>{card.group} · </b>}
            {card.tables ? `${database ? `DB ${database}` : card.columnsFrom === 'code' ? '모델 기준' : 'DB 모름'}${card.columnCount ? ` · 컬럼 ${card.columnCount}개` : ''}` : owner ? `${owner} · ${parts.slice(-2).join('/')}` : parts.slice(-3).join('/')}
          </span>
        </div>
        {fileChange && (
          <span className={`gs-file-status gs-file-status--${fileChange.status}`} data-tip={`${FILE_STATUS[fileChange.status][1]}${fileChange.old ? `\nmain에서는 ${fileChange.old}` : ''}${fileChange.removed.length ? `\n지운 코드 ${fileChange.removed.length}개는 카드 아래에 있습니다.` : ''}`}>
            {FILE_STATUS[fileChange.status][0]}
          </span>
        )}
        {card.layer && (
          <span className="gs-file-card-layer" style={{ color }}>
            {card.layer}
          </span>
        )}
        <button type="button" className="gs-file-card-btn nodrag" data-tip="이 파일을 가운데 두고 앞뒤를 다시 그립니다." aria-label={`${name} 가운데로`} onClick={() => onCenter(card.id)}>
          <LocateFixed size={13} aria-hidden="true" />
        </button>
        {!card.tables && (
          <button type="button" className="gs-file-card-btn nodrag" data-tip="편집기에서 파일을 엽니다." aria-label={`${name} 열기`} onClick={() => onOpenEditor(card.file)}>
            <FileCode2 size={13} aria-hidden="true" />
          </button>
        )}
        {own && (
          <button type="button" className="gs-file-card-btn nodrag" data-tip={notes[own] ? '이 파일의 메모를 고칩니다.' : '이 파일에 메모를 남깁니다. 이 파일이 나오는 모든 그림에 보입니다.'} aria-label={`${name} 메모`} onClick={edit(own, name)}>
            <StickyNote size={13} aria-hidden="true" />
          </button>
        )}
      </div>
      {own && strips(own, name)}
      {rowsOf(card, open).map((row) => {
        const { method, text, full } = rowText(row, owner);
        const note = notes[row.id];
        const change = changes?.nodes[row.id];
        return (
          <div key={row.id} className="gs-file-card-group">
          <div className={`gs-file-card-row${change ? ' gs-file-card-row--changed' : ''}`} onMouseEnter={() => onHover(row.id)} onMouseLeave={() => onHover(null)}>
            <Ends id={row.id} file={card.file} ends={ends} />
            <button type="button" className={`nodrag${row.picked ? ' gs-file-card-picked' : ''}${lit && !lit.has(row.id) ? ' gs-file-card-dim' : ''}`} data-tip={`${full}${row.line ? `\n${row.line}번째 줄` : ''}\n눌러서 상세를 엽니다.`} onClick={() => onPick(row.id)}>
              {method && <b className={`gs-method gs-method--${method.toLowerCase()}`}>{method}</b>}
              <span>{text}</span>
              {row.addresses.length > 1 && <em>+{row.addresses.length - 1}</em>}
            </button>
            {change && <DiffBadge change={change} open={Boolean(code[row.id] && 'diff' in code[row.id])} onToggle={() => onToggleDiff(row.id)} />}
            {!card.tables && (
              <button type="button" className={`gs-code-toggle nodrag${code[row.id] && (change || !('diff' in code[row.id])) ? ' gs-code-toggle--on' : ''}${note ? ' gs-code-toggle--alone' : ''}`} data-tip={code[row.id] ? '코드를 접습니다.' : change ? '이 코드를 카드 안에 펼쳐 봅니다.\nmain과 다른 줄은 초록(추가)·빨강(삭제)으로 보입니다.' : '이 코드를 카드 안에 펼쳐 봅니다.'} aria-label={`${text} 코드 ${code[row.id] ? '접기' : '펼치기'}`} aria-expanded={Boolean(code[row.id])} onClick={() => (change ? onToggleDiff(row.id) : onToggleCode(row.id))}>
                <Braces size={12} aria-hidden="true" />
              </button>
            )}
            {!note && (
              <button type="button" className="gs-note-add nodrag" data-tip="이 코드에 메모를 남깁니다. 이 코드가 나오는 모든 그림에 보입니다." aria-label={`${text} 메모`} onClick={edit(row.id, `${method ? `${method} ` : ''}${text}`)}>
                <StickyNote size={12} aria-hidden="true" />
              </button>
            )}
          </div>
          {code[row.id] && <CodeBlock view={code[row.id]} onOpen={(line) => onOpenEditor(card.file, line)} onClose={() => onToggleCode(row.id)} />}
          {strips(row.id, `${method ? `${method} ` : ''}${text}`)}
          </div>
        );
      })}
      {card.more.length > 0 && (
        <div className="gs-file-card-row">
          <Ends id={MORE} file={card.file} ends={ends} />
          <button type="button" className="nodrag gs-file-card-more" data-tip={open ? '중요한 것만 남기고 접습니다.' : '이 파일에서 이어지는 나머지 코드도 보여줍니다.'} onClick={() => onToggleRows(card.file)}>
            {open ? '접기' : `+ ${card.more.length}개`}
          </button>
        </div>
      )}
      {removed.map((gone) => {
        const key = removedKey(card.file, gone.name);
        return (
          <div key={key} className="gs-file-card-group">
            <div className="gs-file-card-row gs-removed-row">
              <button type="button" className="nodrag" aria-expanded={Boolean(code[key])} data-tip={`main의 ${gone.line}번째 줄에 있던 ${gone.name}이(가) 이 파일에서 없어졌습니다.\n${code[key] ? '지운 줄을 접습니다.' : '눌러서 지운 줄을 봅니다.'}`} onClick={() => onToggleRemoved(card.file, gone.name)}>
                <b className="gs-diff-badge gs-diff-badge--removed">삭제</b>
                <span>{gone.name}</span>
              </button>
            </div>
            {code[key] && <CodeBlock view={code[key]} onOpen={(line) => onOpenEditor(card.file, line)} onClose={() => onToggleRemoved(card.file, gone.name)} />}
          </div>
        );
      })}
      {card.columns && card.columns.length > 0 && (
        <div className="gs-table-columns">
          {card.columns.slice(0, columnsShown(card, open)).map((column) => (
            <div key={column.name} className="gs-table-column" data-tip={`${column.name} ${column.type}${column.pk ? '\n기본 키' : ''}${column.ref ? `\n외래 키 → ${column.ref}` : ''}`}>
              <b className={column.pk ? 'gs-key gs-key--pk' : column.ref ? 'gs-key gs-key--fk' : 'gs-key'}>{column.pk ? 'PK' : column.ref ? 'FK' : ''}</b>
              <span>{column.name}</span>
              <em>{column.ref ? `→ ${column.ref}` : column.type}</em>
            </div>
          ))}
          {(card.columnCount ?? card.columns.length) > FEW_COLUMNS && (
            <button type="button" className="nodrag gs-table-column gs-table-column--more" data-tip={open ? '앞의 컬럼만 남깁니다.' : '컬럼을 모두 봅니다.'} onClick={() => onToggleRows(card.file)}>
              {open ? '접기' : `+ 컬럼 ${(card.columnCount ?? card.columns.length) - FEW_COLUMNS}개`}
              {open && (card.columnCount ?? 0) > card.columns.length && ` (앞 ${card.columns.length}개만)`}
            </button>
          )}
        </div>
      )}
      {card.further && (
        <div className="gs-file-card-foot">
          {card.further.up ? (
            <button type="button" className="gs-mini-btn nodrag" data-tip="이 파일을 부르는 파일을 더 그립니다." onClick={() => onFurther('up', card.file)}>
              <ArrowLeft size={11} aria-hidden="true" /> {card.further.up}개 더
            </button>
          ) : (
            <span />
          )}
          {card.further.down ? (
            <button type="button" className="gs-mini-btn nodrag" data-tip="이 파일이 부르는 파일을 더 그립니다." onClick={() => onFurther('down', card.file)}>
              {card.further.down}개 더 <ArrowRight size={11} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** A call to code in the same file: a short bend along the right side of the card. */
export function BesideEdge({ id, sourceX, sourceY, targetX, targetY, style }: EdgeProps) {
  const bend = 14 + Math.min(20, Math.abs(targetY - sourceY) / 5);
  return <path id={id} className="react-flow__edge-path" style={style} fill="none" d={`M ${sourceX} ${sourceY} C ${sourceX + bend} ${sourceY}, ${targetX + bend} ${targetY}, ${targetX} ${targetY}`} />;
}

/** A line between two cards, around the cards in its way when a route was found for it; else the usual curve. */
export function RoutedEdge({ id, sourceX, sourceY, targetX, targetY, style, markerEnd, data }: EdgeProps) {
  const points = (data as { points?: Point[] } | undefined)?.points;
  if (points && points.length > 1) {
    // Its ends where React Flow put the handles, the runs that leave and meet them kept level.
    const ends = points.map((p) => ({ ...p }));
    const last = ends.length - 1;
    if (last > 1 && ends[1].y === ends[0].y) ends[1].y = sourceY;
    if (last > 1 && ends[last - 1].y === ends[last].y) ends[last - 1].y = targetY;
    ends[0] = { x: sourceX, y: sourceY };
    ends[last] = { x: targetX, y: targetY };
    return <BaseEdge id={id} path={roundedPath(ends)} style={style} markerEnd={markerEnd} />;
  }
  const [path] = getBezierPath({ sourceX, sourceY, sourcePosition: Position.Right, targetX, targetY, targetPosition: Position.Left });
  return <BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} />;
}

/** The box around one repository's cards in a merged drawing. It sits behind the cards and lines. */
export function RepoBoxNode({ data }: NodeProps) {
  const { repo, label } = data as { repo: string; label?: string };
  return (
    <div className="gs-repo-box">
      <span className="gs-repo-box-name" data-tip="끌면 이 상자의 카드가 함께 옮겨집니다.">{label ?? repo}</span>
    </div>
  );
}
