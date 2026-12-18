// Written for this plugin: picks the projects to show as one graph.
import { useEffect, useRef, useState } from 'react';
import { Combine } from 'lucide-react';
import type { WorkspaceInfo } from './../protocol';
import { useInView } from '../utils/useInView.js';
import { workspaceTree } from '../utils/workspace';

interface MergeMenuProps {
  workspaces: WorkspaceInfo[];
  activeWorkspaceId: string;
  isCompact: boolean;
  onMerge: (workspaceIds: string[]) => Promise<void>;
  onToast: (message: string) => void;
}

export function MergeMenu({ workspaces, activeWorkspaceId, isCompact, onMerge, onToast }: MergeMenuProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const menuRef = useInView<HTMLDivElement>(open);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const projects = workspaces.filter((ws) => !ws.id.startsWith('merged:') && !ws.id.startsWith('document:'));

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

  if (projects.length < 2) return null;

  const toggleOpen = (): void => {
    if (!open) {
      const members = activeWorkspaceId.startsWith('merged:')
        ? activeWorkspaceId.slice('merged:'.length).split(',').map(decodeURIComponent)
        : [];
      setPicked(
        projects
          .filter((ws) => ws.hasGraph && (ws.id === activeWorkspaceId || members.includes(ws.path)))
          .map((ws) => ws.id)
      );
    }
    setOpen(!open);
  };

  const merge = async (): Promise<void> => {
    setBusy(true);
    try {
      await onMerge(picked);
      setOpen(false);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '합치지 못했습니다');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gs-chat-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`gs-btn${open ? ' gs-btn--active' : ''}`}
        onClick={toggleOpen}
        aria-expanded={open}
        data-tip="여러 프로젝트를 골라 하나로 합쳐 봅니다."
        aria-label="여러 프로젝트 합쳐 보기"
      >
        <Combine size={13} aria-hidden="true" />
        {!isCompact && <span>합치기</span>}
      </button>
      {open && (
        <div ref={menuRef} className="gs-chat-popover gs-merge-popover" role="dialog" aria-label="합쳐 볼 프로젝트">
          <div className="gs-chat-label">합쳐 볼 프로젝트</div>
          <div className="gs-merge-list">
            {workspaceTree(projects).map((row) => {
              if (row.kind === 'project') {
                return (
                  <div key={row.key} className="gs-merge-group">
                    {row.label}
                  </div>
                );
              }
              const { ws } = row;
              return (
                <label key={ws.id} className="gs-merge-item" data-disabled={!ws.hasGraph} data-depth={row.depth}>
                  <input
                    type="checkbox"
                    checked={picked.includes(ws.id)}
                    disabled={!ws.hasGraph}
                    onChange={(e) =>
                      setPicked((prev) => (e.target.checked ? [...prev, ws.id] : prev.filter((id) => id !== ws.id)))
                    }
                  />
                  <span data-tip={row.depth ? ws.name : undefined}>
                    {row.label}
                    {ws.hasGraph ? '' : ' — Scan 필요'}
                  </span>
                </label>
              );
            })}
          </div>
          <button
            type="button"
            className="gs-btn gs-btn--primary"
            data-tip="고른 프로젝트를 하나의 그래프로 합쳐 엽니다." disabled={picked.length < 2 || busy}
            onClick={() => void merge()}
          >
            {picked.length < 2 ? '2개 이상 고르세요' : `${picked.length}개 합쳐 보기`}
          </button>
        </div>
      )}
    </div>
  );
}
