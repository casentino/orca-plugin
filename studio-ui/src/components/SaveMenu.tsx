// Written for this plugin: saves what is on screen with a note, and opens what was saved before.
import { useEffect, useRef, useState } from 'react';
import { Bookmark, Trash2 } from 'lucide-react';
import type { HostBridge, SavedView, SavedViewInfo } from './../protocol';
import { useInView } from '../utils/useInView.js';

const LENS_NAMES: Record<string, string> = { features: '기능', flow: '흐름', dag: 'Call Flow', radar: 'Radar' };

interface SaveMenuProps {
  bridge: HostBridge;
  workspaceId: string;
  isCompact: boolean;
  /** The saved view on screen now, if one was opened or just saved. */
  current: SavedViewInfo | null;
  defaultName: string;
  collectView: () => SavedView;
  onOpen: (id: string) => void;
  onSaved: (info: SavedViewInfo) => void;
  onToast: (message: string) => void;
}

export function SaveMenu({ bridge, workspaceId, isCompact, current, defaultName, collectView, onOpen, onSaved, onToast }: SaveMenuProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const menuRef = useInView<HTMLDivElement>(open);
  const [list, setList] = useState<SavedViewInfo[]>([]);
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

  const refresh = (): void => {
    void bridge
      .request('views.list', { workspaceId })
      .then(setList)
      .catch(() => setList([]));
  };

  const toggleOpen = (): void => {
    if (!open) {
      setName(current?.name ?? defaultName);
      setMemo(current?.memo ?? '');
      refresh();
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
      const now = Date.now();
      onSaved({ id, name: name.trim(), memo, lens: view.lens, createdAt: overwrite && current ? current.createdAt : now, updatedAt: now });
      onToast(overwrite ? '덮어썼습니다' : '저장했습니다');
      setOpen(false);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '저장하지 못했습니다');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string): Promise<void> => {
    try {
      await bridge.request('views.remove', { workspaceId, id });
      refresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '지우지 못했습니다');
    }
  };

  return (
    <div className="gs-chat-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`gs-btn${open ? ' gs-btn--active' : ''}`}
        onClick={toggleOpen}
        aria-expanded={open}
        data-tip="지금 화면을 이름과 메모를 붙여 저장하고, 저장한 화면을 다시 엽니다."
        aria-label="저장"
      >
        <Bookmark size={13} aria-hidden="true" />
        {!isCompact && <span>저장</span>}
      </button>
      {open && (
        <div ref={menuRef} className="gs-chat-popover gs-save-popover" role="dialog" aria-label="화면 저장">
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
                덮어쓰기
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
          <div className="gs-chat-label">저장한 화면</div>
          <div className="gs-save-list">
            {list.length === 0 && <div className="gs-save-empty">아직 저장한 화면이 없습니다.</div>}
            {list.map((item) => (
              <div key={item.id} className="gs-save-item" data-current={item.id === current?.id}>
                <button
                  type="button"
                  className="gs-save-open"
                  data-tip={item.memo ? `이 화면을 엽니다.\n${item.memo}` : '이 화면을 엽니다.'}
                  onClick={() => {
                    setOpen(false);
                    onOpen(item.id);
                  }}
                >
                  <span className="gs-save-title">{item.name}</span>
                  <span className="gs-save-meta">
                    {LENS_NAMES[item.lens ?? ''] ?? ''} · {new Date(item.updatedAt).toLocaleString()}
                  </span>
                </button>
                <button type="button" className="gs-btn gs-btn--icon" data-tip="이 저장을 지웁니다." aria-label={`${item.name} 지우기`} onClick={() => void remove(item.id)}>
                  <Trash2 size={12} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
