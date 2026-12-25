// Written for this plugin: writes the note on one piece of code. Enter keeps it, Esc leaves it as it was, empty removes it.
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, MessageSquareText, StickyNote } from 'lucide-react';

interface NoteEditorProps {
  label: string;
  text: string;
  onSave: (text: string) => void;
  onCancel: () => void;
  className?: string;
  style?: React.CSSProperties;
}

export function NoteEditor({ label, text, onSave, onCancel, className, style }: NoteEditorProps) {
  const [value, setValue] = useState(text);
  const done = useRef(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save && value.trim() !== text.trim()) onSave(value.trim());
    else onCancel();
  };
  return (
    <div className={`gs-note-editor nodrag nowheel${className ? ` ${className}` : ''}`} style={style} onMouseDown={(e) => e.stopPropagation()}>
      <div className="gs-note-editor-head">
        <StickyNote size={12} aria-hidden="true" />
        <span>{label}</span>
      </div>
      <textarea
        ref={ref}
        value={value}
        rows={3}
        maxLength={4000}
        aria-label={`${label} 메모`}
        placeholder="이 코드에 남길 메모"
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            finish(false);
          } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            finish(true);
          }
        }}
      />
      <small>Enter 저장 · Shift+Enter 줄바꿈 · Esc 취소 · 비우면 지움</small>
    </div>
  );
}

/** How a strip on a card is drawn: as tall as the card gave it, and folded to two lines or showing all its text. */
export interface StripFold {
  height?: number;
  folded?: boolean;
  /** Given when the text is longer than two lines: the button that folds and unfolds it. */
  onToggleFold?: () => void;
}

/** `what` is the strip's name with its object particle (메모를, 주석을). */
function FoldButton({ folded, onToggle, what }: { folded: boolean; onToggle: () => void; what: string }) {
  return (
    <button
      type="button"
      className="gs-strip-fold nodrag"
      data-tip={folded ? `${what} 모두 펼쳐 봅니다.` : `${what} 두 줄로 접습니다.`}
      aria-label={`${what.slice(0, -1)} ${folded ? '펼치기' : '접기'}`}
      aria-expanded={!folded}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
    >
      {folded ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronUp size={12} aria-hidden="true" />}
    </button>
  );
}

const stripClass = (base: string, folded: boolean | undefined, className?: string) =>
  `${base}${folded === false ? ' gs-strip--open' : ''}${className ? ` ${className}` : ''}`;

/** A note as the drawings show it: all its text, or two lines when folded with the rest on hover. */
export function NoteStrip({ text, onEdit, className, height, folded, onToggleFold }: { text: string; onEdit: (e: React.MouseEvent) => void; className?: string } & StripFold) {
  return (
    <div className={stripClass('gs-note-strip nodrag', folded, className)} style={height ? { blockSize: height } : undefined}>
      <button type="button" className="gs-strip-body" data-tip={`${folded === false ? '' : `${text}\n\n`}눌러서 메모를 고칩니다.`} onClick={onEdit}>
        <StickyNote size={11} aria-hidden="true" />
        <span>{text}</span>
      </button>
      {onToggleFold && <FoldButton folded={Boolean(folded)} onToggle={onToggleFold} what="메모를" />}
    </div>
  );
}

/** The comment written on the code in its source: all of it, or two lines when folded with the rest on hover. */
export function CommentStrip({ text, className, height, folded, onToggleFold }: { text: string; className?: string } & StripFold) {
  return (
    <div className={stripClass('gs-comment-strip', folded, className)} style={height ? { blockSize: height } : undefined} data-tip={folded === false ? undefined : `소스의 주석\n\n${text}`}>
      <MessageSquareText size={11} aria-hidden="true" />
      <span>{text}</span>
      {onToggleFold && <FoldButton folded={Boolean(folded)} onToggle={onToggleFold} what="주석을" />}
    </div>
  );
}
