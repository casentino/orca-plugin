// Written for this plugin: saves what is on screen with a note; the 저장 tab lists what was saved.
import { useEffect, useRef, useState } from 'react';
import { Bookmark } from 'lucide-react';
import type { HostBridge, SavedView } from './../protocol';
import { useInView } from '../utils/useInView.js';

/** The saved view on screen: saving again can replace it. */
export interface OpenSaved {
  id: string;
  name: string;
  memo: string;
}

interface SaveMenuProps {
  bridge: HostBridge;
  workspaceId: string;
  isCompact: boolean;
  /** The saved view on screen now, if one was opened or just saved. */
  current: OpenSaved | null;
  defaultName: string;
  collectView: () => SavedView;
  onShowAll: () => void;
  onSaved: (saved: OpenSaved) => void;
  onToast: (message: string) => void;
}

export function SaveMenu({ bridge, workspaceId, isCompact, current, defaultName, collectView, onShowAll, onSaved, onToast }: SaveMenuProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const menuRef = useInView<HTMLDivElement>(open);
  const [name, setName] = useState('');
  const [memo, setMemo] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') setOpen(false);
    };
    const onPointerDown = (ev: MouseEvent): void => {
      if (!wrapRef.current?.contains(ev.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open]);

  const toggleOpen = (): void => {
    if (!open) {
      setName(current?.name ?? defaultName);
      setMemo(current?.memo ?? '');
    }
    setOpen(!open);
  };

  const save = async (overwrite: boolean): Promise<void> => {
    setBusy(true);
    try {
      const view = collectView();
      const { id } = await bridge.request('views.save', {
        workspaceId,
        ...(overwrite && current ? { id: current.id } : {}),
        name: name.trim(),
        memo,
        view
      });
      onSaved({ id, name: name.trim(), memo });
      onToast(overwrite ? '덮어썼습니다' : '저장했습니다');
      setOpen(false);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '저장하지 못했습니다');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gs-chat-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`gs-btn${open ? ' gs-btn--active' : ''}${current ? ' gs-save-btn--current' : ''}`}
        onClick={toggleOpen}
        aria-expanded={open}
        data-tip={
          current
            ? `저장한 "${current.name}"을 보고 있습니다. 눌러서 덮어쓰거나 새로 저장합니다.`
            : '지금 화면을 이름과 메모를 붙여 저장하고, 저장한 화면을 다시 엽니다.'
        }
        aria-label={current ? `저장: ${current.name} 보는 중` : '저장'}
      >
        <Bookmark size={13} aria-hidden="true" fill={current ? 'currentColor' : 'none'} />
        {!isCompact && <span>저장</span>}
        {!isCompact && current && <span className="gs-save-current">{current.name}</span>}
      </button>
      {open && (
        <div ref={menuRef} className="gs-chat-popover gs-save-popover" role="dialog" aria-label="화면 저장">
          {current ? (
            <div className="gs-save-open">
              <span>보고 있는 저장</span>
              <strong>{current.name}</strong>
            </div>
          ) : (
            <div className="gs-save-open gs-save-open--none">저장하지 않은 화면입니다</div>
          )}
          <div className="gs-chat-label">지금 화면 저장</div>
          <input className="gs-save-name" value={name} maxLength={200} placeholder="이름" aria-label="이름" onChange={(e) => setName(e.target.value)} />
          <textarea className="gs-save-memo" value={memo} rows={4} placeholder="파악한 내용 메모" aria-label="메모" onChange={(e) => setMemo(e.target.value)} />
          <div className="gs-save-actions">
            {current && (
              <button
                type="button"
                className="gs-btn gs-btn--primary"
                disabled={busy || !name.trim()}
                data-tip={`열어 둔 "${current.name}"을 지금 화면과 메모로 바꿉니다.`}
                onClick={() => void save(true)}
              >
                이 저장에 덮어쓰기
              </button>
            )}
            <button
              type="button"
              className={`gs-btn${current ? '' : ' gs-btn--primary'}`}
              disabled={busy || !name.trim()}
              data-tip="지금 화면을 새 항목으로 저장합니다. 흐름은 글로도 함께 남습니다."
              onClick={() => void save(false)}
            >
              {current ? '새로 저장' : '저장'}
            </button>
          </div>
          <button
            type="button"
            className="gs-save-all"
            data-tip="모든 프로젝트에서 저장한 화면을 저장 탭에서 봅니다."
            onClick={() => {
              setOpen(false);
              onShowAll();
            }}
          >
            저장한 화면 모두 보기
          </button>
        </div>
      )}
    </div>
  );
}
