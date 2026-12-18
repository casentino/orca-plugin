import { useEffect, useRef, useState, type ReactNode } from 'react';
import type {
  GraphSummary,
  HostCapabilities,
  SearchHit,
  WorkspaceInfo
} from './../protocol';
import {
  Activity,
  Bookmark,
  Download,
  ExternalLink,
  GitBranch,
  LayoutGrid,
  ListTree,
  Play,
  RefreshCw,
  Search,
  Wrench,
  Waypoints,
  X
} from 'lucide-react';

import { MergeMenu } from './MergeMenu';
import { workspaceTree } from '../utils/workspace';

export type ActiveLens = 'features' | 'flow' | 'dag' | 'radar' | 'saved';

interface TopBarProps {
  workspaces: WorkspaceInfo[];
  activeWorkspaceId: string;
  onSelectWorkspace: (workspaceId: string) => void;
  capabilities: HostCapabilities;
  summary: GraphSummary | null;
  activeLens: ActiveLens;
  onChangeLens: (lens: ActiveLens) => void;
  onRefresh: () => void;
  onSync: (mode: 'update' | 'extract') => void;
  onOpenWindow?: () => void;
  onMerge: (workspaceIds: string[]) => Promise<void>;
  onToast: (message: string) => void;
  onToggleTools?: () => void;
  toolsOpen: boolean;
  onExport?: () => void;
  exportLabel: string;
  canExport: boolean;
  onSearchQuery: (query: string) => Promise<SearchHit[]>;
  onSelectSearchHit: (hit: SearchHit) => void;
  activeLanguage: string | null;
  activeFolder: string | null;
  onChangeLanguage: (lang: string | null) => void;
  onChangeFolder: (folder: string | null) => void;
  isRefreshing: boolean;
  isSyncing: boolean;
  isCompact: boolean;
  /** Shown right before the tools button. */
  saveMenu?: ReactNode;
}

export function TopBar({
  workspaces,
  activeWorkspaceId,
  onSelectWorkspace,
  capabilities,
  summary,
  activeLens,
  onChangeLens,
  onRefresh,
  onSync,
  onOpenWindow,
  onMerge,
  onToast,
  onToggleTools,
  toolsOpen,
  onExport,
  exportLabel,
  canExport,
  onSearchQuery,
  onSelectSearchHit,
  activeLanguage,
  activeFolder,
  onChangeLanguage,
  onChangeFolder,
  isRefreshing,
  isSyncing,
  isCompact,
  saveMenu
}: TopBarProps) {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [openDropdown, setOpenDropdown] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent): void => {
      if (ev.key !== '/' || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      const target = ev.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      ev.preventDefault();
      inputRef.current?.focus();
      setOpenDropdown(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const onPointerDown = (ev: MouseEvent): void => {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) {
        setOpenDropdown(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const trimmed = query.trim();
    if (!openDropdown && !trimmed) {
      setHits([]);
      return;
    }
    const timer = setTimeout(() => {
      void onSearchQuery(trimmed)
        .then((res) => {
          if (!cancelled) {
            setHits(res);
            setActiveIndex(0);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setHits([]);
          }
        });
    }, 90);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, openDropdown, onSearchQuery]);

  const handleChooseHit = (hit: SearchHit): void => {
    setOpenDropdown(false);
    setQuery(hit.label);
    onSelectSearchHit(hit);
  };

  const isStale = Boolean(summary?.loaded && summary.freshness.isStale);

  return (
    <header className={`gs-topbar${isCompact ? ' gs-topbar--compact' : ''}`}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minInlineSize: 0 }}>
        <div className="gs-brand">
          <span className="gs-brand-dot" aria-hidden="true" />
          <span>Graphify Studio</span>
        </div>

        {capabilities.workspaceSwitch && workspaces.length > 0 && (
          <select
            data-tip="볼 프로젝트를 고릅니다. no graph는 아직 분석하지 않은 프로젝트입니다." aria-label="Workspace"
            className="gs-select"
            value={activeWorkspaceId}
            onChange={(e) => onSelectWorkspace(e.target.value)}
          >
            {workspaceTree(workspaces).map((row) =>
              row.kind === 'project' ? (
                <option key={row.key} disabled>
                  {row.label}
                </option>
              ) : (
                <option key={row.ws.id} value={row.ws.id}>
                  {row.depth ? '\u00a0\u00a0\u00a0└ ' : ''}
                  {/* The closed select shows only this text, so the chosen worktree keeps its repository name. */}
                  {row.ws.id === activeWorkspaceId ? row.ws.name : row.label}
                  {row.ws.hasGraph ? '' : ' (no graph)'}
                </option>
              )
            )}
          </select>
        )}
      </div>

      <nav className="gs-nav-tabs" aria-label="Graph lenses" role="tablist">
        {!activeWorkspaceId.startsWith('document:') && (
          <button
            type="button"
            role="tab"
            data-tip="도메인, 지면, 페이지 단위로 나눠 보고 서로 어떻게 부르는지 봅니다." aria-selected={activeLens === 'features'}
            className="gs-tab"
            onClick={() => onChangeLens('features')}
          >
            <LayoutGrid size={13} aria-hidden="true" />
            <span>기능</span>
          </button>
        )}
        <button
          type="button"
          role="tab"
          data-tip="코드 하나에서 시작해 실행되는 순서대로 위에서 아래로 봅니다." aria-selected={activeLens === 'flow'}
          className="gs-tab"
          onClick={() => onChangeLens('flow')}
        >
          <ListTree size={13} aria-hidden="true" />
          <span>흐름</span>
        </button>
        <button
          type="button"
          role="tab"
          data-tip="파일 안의 API 주소와 메서드가 어떻게 이어지는지 그림으로 보고, 고치면 영향받는 곳을 찾습니다." aria-selected={activeLens === 'dag'}
          className="gs-tab"
          onClick={() => onChangeLens('dag')}
        >
          <Waypoints size={13} aria-hidden="true" />
          <span>{isCompact ? 'DAG' : 'Call Flow & Blast'}</span>
        </button>
        <button
          type="button"
          role="tab"
          data-tip="연결이 지나치게 많은 코드, 순환 import처럼 조심할 곳을 모아 봅니다." aria-selected={activeLens === 'radar'}
          className="gs-tab"
          onClick={() => onChangeLens('radar')}
        >
          <Activity size={13} aria-hidden="true" />
          <span>{isCompact ? 'Radar' : 'Risk Radar'}</span>
        </button>
        <button
          type="button"
          role="tab"
          data-tip="모든 프로젝트에서 저장한 화면을 모아 보고, 다시 열거나 이름과 메모를 고칩니다." aria-selected={activeLens === 'saved'}
          className="gs-tab"
          onClick={() => onChangeLens('saved')}
        >
          <Bookmark size={13} aria-hidden="true" />
          <span>저장</span>
        </button>
      </nav>

      <div className="gs-search-wrap" ref={wrapRef}>
        <div className="gs-search-input-box">
          <Search size={13} aria-hidden="true" style={{ color: 'var(--gs-muted)', flexShrink: 0 }} />
          <input
            ref={inputRef}
            type="search"
            aria-label="Search symbols or files"
            placeholder="Search symbols, files, or ask in words..."
            value={query}
            onFocus={() => setOpenDropdown(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpenDropdown(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setOpenDropdown(false);
                inputRef.current?.blur();
              } else if (e.key === 'ArrowDown' && hits.length > 0) {
                e.preventDefault();
                setActiveIndex((prev) => (prev + 1) % hits.length);
              } else if (e.key === 'ArrowUp' && hits.length > 0) {
                e.preventDefault();
                setActiveIndex((prev) => (prev - 1 + hits.length) % hits.length);
              } else if (e.key === 'Enter' && hits[activeIndex]) {
                e.preventDefault();
                handleChooseHit(hits[activeIndex]);
              }
            }}
          />
          <kbd className="gs-kbd">/</kbd>
        </div>

        {openDropdown && hits.length > 0 && (
          <div className="gs-search-dropdown" role="listbox" aria-label="Search results">
            {hits.map((hit, idx) => (
              <button
                key={hit.id}
                type="button"
                role="option"
                aria-selected={idx === activeIndex}
                data-tip={`이 코드를 고릅니다.\n${hit.sourceFile ?? hit.label}`}
                data-active={idx === activeIndex ? 'true' : 'false'}
                className="gs-search-hit"
                onClick={() => handleChooseHit(hit)}
              >
                <span className="gs-search-hit-top">
                  <span>{hit.label}</span>
                  <span style={{ fontSize: 10.5, color: 'var(--gs-muted)' }}>
                    C{hit.community} · deg {hit.degree}
                  </span>
                </span>
                <span className="gs-search-hit-sub">
                  {hit.sourceFile ?? hit.fileType}
                  {hit.sourceLocation ? `:${hit.sourceLocation}` : ''}
                </span>
                {hit.note && <span className="gs-search-hit-note">{hit.note}</span>}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="gs-topbar-actions">
        {summary?.loaded && (
          <span
            className={`gs-badge ${isStale ? 'gs-badge--stale' : 'gs-badge--fresh'}`}
            data-tip={
              summary.freshness.builtAtCommit
                ? `${isStale ? '분석한 뒤에 커밋이 바뀌었습니다. Sync를 누르면 맞춰집니다.' : '지금 커밋까지 분석했습니다.'}\n분석한 커밋 ${summary.freshness.builtAtCommit.slice(0, 8)} · 지금 ${summary.freshness.headCommit?.slice(0, 8) ?? '알 수 없음'}`
                : '어느 커밋을 분석한 것인지 알 수 없습니다.'
            }
          >
            <GitBranch size={11} aria-hidden="true" />
            <span>{isStale ? 'Stale' : 'HEAD'}</span>
          </span>
        )}

        <button
          type="button"
          className="gs-btn"
          onClick={() => onSync('update')}
          disabled={isSyncing || isRefreshing}
          data-tip="바뀐 파일만 다시 분석합니다. 분석한 적이 없으면 처음부터 합니다."
          aria-label="Sync graphify"
        >
          <RefreshCw size={13} className={isSyncing ? 'gs-spin' : undefined} aria-hidden="true" />
          <span>{isSyncing ? 'Syncing...' : 'Sync'}</span>
        </button>

        <button
          type="button"
          className="gs-btn"
          onClick={() => onSync('extract')}
          disabled={isSyncing || isRefreshing}
          data-tip="프로젝트 전체를 처음부터 다시 분석합니다. 큰 프로젝트는 오래 걸립니다."
          aria-label="Full scan"
        >
          <Play size={12} aria-hidden="true" />
          {!isCompact && <span>Scan</span>}
        </button>

        <button
          type="button"
          className="gs-btn"
          onClick={onRefresh}
          disabled={isRefreshing || isSyncing}
          data-tip="다시 분석하지 않고, 저장된 분석 결과만 새로 읽습니다."
          aria-label="Refresh graph"
        >
          <RefreshCw size={13} aria-hidden="true" />
          {!isCompact && <span>{isRefreshing ? 'Loading...' : 'Reload'}</span>}
        </button>

        <MergeMenu
          workspaces={workspaces}
          activeWorkspaceId={activeWorkspaceId}
          isCompact={isCompact}
          onMerge={onMerge}
          onToast={onToast}
        />

        {saveMenu}

        {onToggleTools && (
          <button
            type="button"
            className={`gs-btn${toolsOpen ? ' gs-btn--active' : ''}`}
            onClick={onToggleTools}
            aria-expanded={toolsOpen}
            data-tip="영향 범위, 호출 추적, 내보내기, PR 현황, 업데이트를 엽니다."
            aria-label="도구"
          >
            <Wrench size={13} aria-hidden="true" />
            {!isCompact && <span>도구</span>}
          </button>
        )}

        {onOpenWindow && (
          <button
            type="button"
            className="gs-btn"
            onClick={onOpenWindow}
            data-tip="지금 프로젝트를 별도 창으로 띄웁니다."
            aria-label="새 창으로 열기"
          >
            <ExternalLink size={13} aria-hidden="true" />
            {!isCompact && <span>새 창</span>}
          </button>
        )}

        {onExport && (
          <button
            type="button"
            className="gs-btn"
            onClick={onExport}
            disabled={!canExport}
            data-tip="지금 보이는 그림을 SVG 파일로 저장합니다." aria-label={`Export ${exportLabel}`}
          >
            <Download size={13} aria-hidden="true" />
            <span>{exportLabel}</span>
          </button>
        )}
      </div>

      {/* Elsewhere it only narrows the search, so it shows there when it is in use. */}
      {summary?.loaded &&
        (activeLens === 'radar' || activeLanguage || activeFolder) &&
        ((summary.availableLanguages?.length ?? 0) > 1 ||
          (summary.availableFolders?.length ?? 0) > 1) && (
          <div className="gs-filter-bar" role="region" aria-label="Language and folder filters">
            {(summary.availableLanguages?.length ?? 0) > 1 && (
              <div className="gs-chip-scroll" role="group" aria-label="Language filter">
                <button
                  type="button"
                  className="gs-chip"
                  data-tip="언어를 가리지 않고 모두 봅니다." aria-pressed={!activeLanguage}
                  onClick={() => onChangeLanguage(null)}
                >
                  All Langs
                </button>
                {summary.availableLanguages?.slice(0, 6).map((lang) => (
                  <button
                    key={lang.id}
                    type="button"
                    className="gs-chip"
                    data-tip={`${lang.label} 코드만 봅니다. 다시 누르면 모두 봅니다.\n검색과 Risk Radar에 적용됩니다.`} aria-pressed={activeLanguage === lang.id}
                    onClick={() => onChangeLanguage(activeLanguage === lang.id ? null : lang.id)}
                  >
                    <span>{lang.label}</span>
                    <span style={{ opacity: 0.7 }}>({lang.count.toLocaleString()})</span>
                  </button>
                ))}
              </div>
            )}

            {(summary.availableFolders?.length ?? 0) > 1 && (
              <select
                data-tip="고른 폴더의 코드만 봅니다. 검색과 Risk Radar에 적용됩니다." aria-label="Folder filter"
                className="gs-select"
                value={activeFolder ?? ''}
                onChange={(e) => onChangeFolder(e.target.value || null)}
              >
                <option value="">All folders</option>
                {summary.availableFolders?.map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {folder.label} ({folder.count.toLocaleString()})
                  </option>
                ))}
              </select>
            )}

            {(activeLanguage || activeFolder) && (
              <button
                type="button"
                className="gs-chip"
                data-tip="언어와 폴더 거르기를 모두 풉니다."
                onClick={() => {
                  onChangeLanguage(null);
                  onChangeFolder(null);
                }}
              >
                <X size={11} aria-hidden="true" />
                <span>Clear</span>
              </button>
            )}
          </div>
        )}
    </header>
  );
}
