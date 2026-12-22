// Written for this plugin: every saved view from every project in one list, to read, reopen, rename or remove.
import { useEffect, useMemo, useState } from 'react';
import { FolderOpen, Pencil, PencilRuler, Search, StickyNote, Trash2 } from 'lucide-react';
import type { HostBridge, SavedViewInfo } from './../protocol';
import { filterSaved, pickSaved } from '../utils/saved.js';
import type { OrphanNote } from '../utils/notes.js';

const LENS_NAMES: Record<string, string> = { features: '기능', flow: '흐름', dag: 'Call Flow', radar: 'Radar' };
const MARK = '<!-- graph-studio:view -->';

interface SavedLensProps {
  bridge: HostBridge;
  /** The saved view on screen, if any. */
  currentId: string | null;
  onOpen: (id: string) => void;
  /** Opens the view to change its drawing, then save it back. */
  onEdit: (id: string) => void;
  /** A name or memo changed, or the view was removed. */
  onChanged: (id: string, info: SavedViewInfo | null) => void;
  onToast: (message: string) => void;
  /** Notes in this project whose code is no longer in the graph. */
  orphans: OrphanNote[];
  onRemoveOrphan: (key: string) => void;
}

/** Notes whose code is gone: shown so they can be read once more and removed. */
function LostNotes({ orphans, onRemove }: { orphans: OrphanNote[]; onRemove: (key: string) => void }) {
  if (!orphans.length) return null;
  return (
    <details className="gs-lost-notes">
      <summary>
        <StickyNote size={12} aria-hidden="true" /> 코드를 찾지 못한 메모 {orphans.length}개
      </summary>
      {orphans.map((o) => (
        <div key={o.key} className="gs-lost-note">
          <div>
            <strong>{o.label ?? o.id}</strong>
            <span>{[o.project, o.file && `${o.file}${o.line ? `:${o.line}` : ''}`].filter(Boolean).join(' · ')}</span>
            <p>{o.text}</p>
          </div>
          <button type="button" className="gs-btn gs-btn--danger" data-tip="이 메모를 지웁니다. 되돌릴 수 없습니다." onClick={() => onRemove(o.key)}>
            <Trash2 size={12} aria-hidden="true" />
          </button>
        </div>
      ))}
    </details>
  );
}

export function SavedLens({ bridge, currentId, onOpen, onEdit, onChanged, onToast, orphans, onRemoveOrphan }: SavedLensProps) {
  const [list, setList] = useState<SavedViewInfo[] | null>(null);
  const [query, setQuery] = useState('');
  const [project, setProject] = useState('');
  const [chosen, setChosen] = useState<string | null>(currentId);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [memo, setMemo] = useState('');
  // The text written for the view, under its memo: it can be written over by hand.
  const [body, setBody] = useState('');
  const [bodyDraft, setBodyDraft] = useState('');
  const [confirming, setConfirming] = useState(false);

  // Read again quietly: a failure then keeps what is listed.
  const load = (quiet = false): void => {
    void bridge
      .request('views.list', {})
      .then(setList)
      .catch((err) => {
        if (quiet) return;
        setList((prev) => prev ?? []);
        onToast(err instanceof Error ? err.message : '저장한 화면을 읽지 못했습니다');
      });
  };
  // Agents save too, so the list is read again now and then and whenever the panel comes back.
  useEffect(() => {
    load();
    const again = (): void => {
      if (!document.hidden) load(true);
    };
    const timer = window.setInterval(again, 10_000);
    window.addEventListener('focus', again);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', again);
    };
  }, [bridge]);

  // One entry per project or merged set, named as it was when saved.
  const projects = useMemo(() => {
    const names = new Map<string, string>();
    for (const e of list ?? []) if (!names.has(e.project)) names.set(e.project, e.projectName);
    return [...names].sort((a, b) => a[1].localeCompare(b[1]));
  }, [list]);
  const shown = useMemo(() => filterSaved(list ?? [], query, project), [list, query, project]);
  const item = pickSaved(shown, chosen);

  useEffect(() => {
    setEditing(false);
    setConfirming(false);
    setText('');
    setBody('');
    if (!item) return;
    let current = true;
    void bridge
      .request('views.get', { id: item.id })
      .then(({ markdown }) => {
        if (!current) return;
        setText(markdown.replace(MARK, '').replace(/^# .*\n/, '').trim());
        const at = markdown.indexOf(MARK);
        setBody(at < 0 ? '' : markdown.slice(at + MARK.length).trim());
      })
      .catch(() => {
        if (current) setText('');
      });
    return () => {
      current = false;
    };
  }, [bridge, item?.id, item?.updatedAt]);

  const saveEdit = async (): Promise<void> => {
    if (!item) return;
    try {
      await bridge.request('views.update', { id: item.id, name: name.trim(), memo, ...(bodyDraft !== body && { text: bodyDraft }) });
      onChanged(item.id, { ...item, name: name.trim(), memo, updatedAt: Date.now() });
      setEditing(false);
      load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '고치지 못했습니다');
    }
  };

  const remove = async (): Promise<void> => {
    if (!item) return;
    if (!confirming) {
      setConfirming(true);
      return;
    }
    try {
      await bridge.request('views.remove', { id: item.id });
      onChanged(item.id, null);
      setList((prev) => (prev ?? []).filter((e) => e.id !== item.id));
      setChosen(null);
      load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '지우지 못했습니다');
    }
  };

  if (list === null) return <div className="gs-saved gs-saved--empty">불러오는 중…</div>;
  if (list.length === 0) {
    return (
      <div className="gs-saved gs-saved--empty">
        <LostNotes orphans={orphans} onRemove={onRemoveOrphan} />
        아직 저장한 화면이 없습니다. 흐름이나 Call Flow에서 파악한 것을 상단의 <strong>저장</strong> 버튼으로 남기면 여기에 모입니다.
      </div>
    );
  }

  return (
    <div className="gs-saved">
      <aside className="gs-saved-side">
        <div className="gs-saved-filters">
          <label className="gs-saved-search">
            <Search size={12} aria-hidden="true" />
            <input value={query} placeholder="이름, 메모 찾기" aria-label="저장한 화면 찾기" onChange={(e) => setQuery(e.target.value)} />
          </label>
          <select
            className="gs-select"
            value={project}
            aria-label="프로젝트"
            data-tip="이 프로젝트에서 저장한 것만 봅니다."
            onChange={(e) => setProject(e.target.value)}
          >
            <option value="">모든 프로젝트</option>
            {projects.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <LostNotes orphans={orphans} onRemove={onRemoveOrphan} />
        <div className="gs-saved-list" role="listbox" aria-label="저장한 화면">
          {shown.length === 0 && <div className="gs-save-empty">맞는 것이 없습니다.</div>}
          {shown.map((e) => (
            <button
              key={e.id}
              type="button"
              role="option"
              aria-selected={e.id === item?.id}
              className="gs-saved-row"
              data-current={e.id === currentId}
              data-tip={e.id === currentId ? '지금 화면에 열려 있습니다.' : '내용을 봅니다. 열기를 누르면 그 화면으로 갑니다.'}
              onClick={() => setChosen(e.id)}
              onDoubleClick={() => onOpen(e.id)}
            >
              <span className="gs-save-title">{e.name}</span>
              <span className="gs-save-meta">
                {e.projectName} · {LENS_NAMES[e.lens ?? ''] ?? ''} · {new Date(e.updatedAt).toLocaleString()}
              </span>
              {e.memo && <span className="gs-saved-memo">{e.memo.split('\n')[0]}</span>}
            </button>
          ))}
        </div>
      </aside>
      {item && (
        <section className="gs-saved-detail" aria-label={item.name}>
          {editing ? (
            <div className="gs-saved-edit">
              <input className="gs-save-name" value={name} maxLength={200} aria-label="이름" onChange={(e) => setName(e.target.value)} />
              <textarea className="gs-save-memo" value={memo} rows={6} aria-label="메모" placeholder="파악한 내용 메모" onChange={(e) => setMemo(e.target.value)} />
              <label className="gs-saved-body-label" htmlFor="gs-saved-body">
                글 <small>흐름·코드 설명. 고쳐 두면 그림을 다시 저장할 때까지 그대로 남습니다.</small>
              </label>
              <textarea id="gs-saved-body" className="gs-save-memo gs-saved-body" value={bodyDraft} rows={16} aria-label="글" spellCheck={false} onChange={(e) => setBodyDraft(e.target.value)} />
              <div className="gs-save-actions">
                <button type="button" className="gs-btn" data-tip="고치지 않고 돌아갑니다." onClick={() => setEditing(false)}>
                  취소
                </button>
                <button type="button" className="gs-btn gs-btn--primary" disabled={!name.trim()} data-tip="이름, 메모, 글을 바꿉니다. 그림은 그대로입니다." onClick={() => void saveEdit()}>
                  저장
                </button>
              </div>
            </div>
          ) : (
            <header className="gs-saved-head">
              <div className="gs-saved-heading">
                <h2>{item.name}</h2>
                <span className="gs-save-meta">
                  {item.projectName} · {LENS_NAMES[item.lens ?? ''] ?? ''} · {new Date(item.updatedAt).toLocaleString()}
                </span>
              </div>
              <div className="gs-save-actions">
                <button type="button" className="gs-btn gs-btn--primary" data-tip="저장할 때 화면 그대로 엽니다. 합친 프로젝트면 다시 합쳐서 엽니다." onClick={() => onOpen(item.id)}>
                  <FolderOpen size={13} aria-hidden="true" />
                  <span>열기</span>
                </button>
                <button
                  type="button"
                  className="gs-btn"
                  data-tip="그 화면을 열어 탭, 시작점, 핀, 펼친 카드를 바꾼 뒤 위의 「변경 저장」으로 이 저장에 덮어씁니다."
                  onClick={() => onEdit(item.id)}
                >
                  <PencilRuler size={13} aria-hidden="true" />
                  <span>그림 수정</span>
                </button>
                <button
                  type="button"
                  className="gs-btn"
                  data-tip="이름, 메모, 글을 고칩니다."
                  onClick={() => {
                    setName(item.name);
                    setMemo(item.memo);
                    setBodyDraft(body);
                    setEditing(true);
                  }}
                >
                  <Pencil size={13} aria-hidden="true" />
                  <span>글 수정</span>
                </button>
                <button
                  type="button"
                  className={`gs-btn${confirming ? ' gs-btn--danger' : ''}`}
                  data-tip={confirming ? '한 번 더 누르면 지웁니다.' : '이 저장을 지웁니다.'}
                  onClick={() => void remove()}
                  onBlur={() => setConfirming(false)}
                >
                  <Trash2 size={13} aria-hidden="true" />
                  <span>{confirming ? '정말 지우기' : '지우기'}</span>
                </button>
              </div>
            </header>
          )}
          {!editing && <pre className="gs-saved-text">{text}</pre>}
        </section>
      )}
    </div>
  );
}
