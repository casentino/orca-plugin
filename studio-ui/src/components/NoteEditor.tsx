// Written for this plugin: writes the note on one piece of code. Enter keeps it, Esc leaves it as it was, empty removes it.
import { useEffect, useRef, useState } from 'react';
import { MessageSquareText, StickyNote } from 'lucide-react';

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

/** A note as the drawings show it: two lines, the rest on hover. */
export function NoteStrip({ text, onEdit, className }: { text: string; onEdit: (e: React.MouseEvent) => void; className?: string }) {
  return (
    <button type="button" className={`gs-note-strip nodrag${className ? ` ${className}` : ''}`} data-tip={`${text}\n\n눌러서 메모를 고칩니다.`} onClick={onEdit}>
      <StickyNote size={11} aria-hidden="true" />
      <span>{text}</span>
    </button>
  );
}

/** The comment written on the code in its source: two lines, the rest on hover. */
export function CommentStrip({ text, className }: { text: string; className?: string }) {
  return (
    <div className={`gs-comment-strip${className ? ` ${className}` : ''}`} data-tip={`소스의 주석\n\n${text}`}>
      <MessageSquareText size={11} aria-hidden="true" />
      <span>{text}</span>
    </div>
  );
}
