import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNotes } from './utils/useNotes.js';
import { popSpot, pushSpot, type Spot } from './utils/backStack.js';
import type {
  AgentApproval,
  CardsViewState,
  FlowViewState,
  LensRestore,
  SavedView,
  SavedViewEntry,
  GraphSummary,
  HostBridge,
  NodeDetail,
  SearchHit,
  SubgraphMode,
  WorkspaceInfo
} from './protocol';
import { detectHostBridge } from './bridge/index.js';
import { CardLens } from './components/CardLens.js';
import { FeatureLens } from './components/FeatureLens.js';
import { FlowLens } from './components/FlowLens.js';
import { InspectorDrawer } from './components/InspectorDrawer.js';
import { PinBasketBar, type PinnedNodeItem } from './components/PinBasketBar.js';
import { AnswerWindow } from './components/AnswerWindow.js';
import { RadarLens } from './components/RadarLens.js';
import { EmptyGraphView, ErrorBanner, LoadingView } from './components/StatusViews.js';
import { ToolsPanel } from './components/ToolsPanel.js';
import { ApprovalBar } from './components/ApprovalBar.js';
import { SaveMenu, type OpenSaved } from './components/SaveMenu.js';
import { SavedEditBar } from './components/SavedEditBar.js';
import { SavedLens } from './components/SavedLens.js';
import { Tooltips } from './components/Tooltips.js';
import { TopBar, type ActiveLens } from './components/TopBar.js';
import { applyThemeMode, detectInitialTheme } from './utils/theme.js';
import { selectInitialWorkspaceId } from './utils/workspace.js';

interface AppProps {
  bridge?: HostBridge;
}

export function App({ bridge: providedBridge }: AppProps) {
  const bridge = useMemo(() => providedBridge ?? detectHostBridge(), [providedBridge]);
  const shellRef = useRef<HTMLDivElement>(null);
  const exportFnRef = useRef<(() => Promise<void>) | null>(null);

  const [workspaces, setWorkspaces] = useState<WorkspaceInfo[]>([]);
  const workspacesRef = useRef(workspaces);
  workspacesRef.current = workspaces;
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>('');
  const activeWorkspaceIdRef = useRef<string>('');
  activeWorkspaceIdRef.current = activeWorkspaceId;
  const [summary, setSummary] = useState<GraphSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [activeLanguage, setActiveLanguage] = useState<string | null>(null);
  const [activeFolder, setActiveFolder] = useState<string | null>(null);
  const activeLanguageRef = useRef<string | null>(null);
  const activeFolderRef = useRef<string | null>(null);
  activeLanguageRef.current = activeLanguage;
  activeFolderRef.current = activeFolder;
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [approvals, setApprovals] = useState<AgentApproval[]>([]);

  const [chosenLens, setActiveLens] = useState<ActiveLens>('features');
  const [featureId, setFeatureId] = useState<string | null>(null);
  const [drawnUnitIds, setDrawnUnitIds] = useState<string[]>([]);
  const [dagMode, setDagMode] = useState<SubgraphMode>('community');
  const [dagFocusNodeId, setDagFocusNodeId] = useState<string | null>(null);
  const [dagStartIds, setDagStartIds] = useState<string[]>([]);
  const [dagTargetNodeId, setDagTargetNodeId] = useState<string | null>(null);
  const [dagCommunityId, setDagCommunityId] = useState<string | null>(null);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [nodeDetail, setNodeDetail] = useState<NodeDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [pinnedNodes, setPinnedNodes] = useState<PinnedNodeItem[]>([]);
  const [canExport, setCanExport] = useState(false);
  // Saved views: the one on screen, and what each lens is handed back when one is opened.
  const [savedView, setSavedView] = useState<OpenSaved | null>(null);
  // The saved view whose drawing is being changed: saving puts the change back into it.
  const [editingSaved, setEditingSaved] = useState<OpenSaved | null>(null);
  // Another project, a merge or another saved view on screen ends the change.
  useEffect(() => {
    setEditingSaved((editing) => (editing && savedView?.id === editing.id ? editing : null));
  }, [savedView]);
  const [flowRestore, setFlowRestore] = useState<LensRestore<FlowViewState> | null>(null);
  const [cardsRestore, setCardsRestore] = useState<LensRestore<CardsViewState> | null>(null);
  const flowViewRef = useRef<(() => FlowViewState) | null>(null);
  const cardsViewRef = useRef<(() => CardsViewState) | null>(null);
  const registerFlowView = useCallback((read: (() => FlowViewState) | null) => {
    flowViewRef.current = read;
  }, []);
  const registerCardsView = useCallback((read: (() => CardsViewState) | null) => {
    cardsViewRef.current = read;
  }, []);
  const openSavedRef = useRef<(id: string, edit?: boolean) => void>(() => {});
  const [isCompact, setIsCompact] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 520 : false
  );

  const showToast = useCallback((message: string) => {
    setToast(message);
  }, []);

  const pinnedIds = useMemo(() => new Set(pinnedNodes.map((n) => n.id)), [pinnedNodes]);
  // Places to go back to after moving to linked code from the inspector.
  const [backStack, setBackStack] = useState<Spot[]>([]);
  const [nodeComment, setNodeComment] = useState<{ id: string; text: string | null } | null>(null);
  // The comment in the source of the code shown in the inspector.
  useEffect(() => {
    const workspaceId = summary?.workspaceId;
    if (!nodeDetail || !workspaceId || workspaceId.startsWith('document:')) return;
    let stale = false;
    const id = nodeDetail.id;
    bridge
      .request('graph.comments', { workspaceId, ids: [id] })
      .then((map) => !stale && setNodeComment({ id, text: map[id] ?? null }))
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [bridge, nodeDetail, summary?.workspaceId]);
  const { notes, orphans, setNote, removeOrphan } = useNotes(bridge, summary?.workspaceId ?? (activeWorkspaceId || null), summary, showToast);

  const togglePinNode = useCallback((id: string, label: string) => {
    setPinnedNodes((prev) =>
      prev.some((item) => item.id === id)
        ? prev.filter((item) => item.id !== id)
        : [...prev, { id, label }]
    );
  }, []);

  const removePinnedNode = useCallback((id: string) => {
    setPinnedNodes((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearPinnedNodes = useCallback(() => {
    setPinnedNodes([]);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  // Automatic updates run unseen; say so only when one needs the person.
  useEffect(() => {
    bridge
      .request('studio.update', {})
      .then((state) => {
        if (state.auto && state.status === 'approval') setToast('새 버전이 승인을 기다립니다. 도구 맨 아래를 보세요.');
      })
      .catch(() => {});
  }, [bridge]);

  // Apply initial theme and watch container width for compact mode (< 520px)
  useEffect(() => {
    applyThemeMode(detectInitialTheme());
    const el = shellRef.current;
    if (!el || typeof ResizeObserver === 'undefined') {
      const onResize = () => setIsCompact(window.innerWidth < 520);
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? window.innerWidth;
      setIsCompact(width < 520);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const loadWorkspaceGraph = useCallback(
    async (
      workspaceId?: string,
      rawGraphText?: string | null,
      filterOverride?: { language: string | null; folder: string | null }
    ) => {
      setIsRefreshing(true);
      setErrorBanner(null);
      const lang = filterOverride ? filterOverride.language : activeLanguageRef.current;
      const fld = filterOverride ? filterOverride.folder : activeFolderRef.current;
      try {
        const nextSummary = await bridge.request('graph.summary', {
          workspaceId: workspaceId || undefined,
          rawGraphText: rawGraphText ?? undefined,
          language: lang || undefined,
          folder: fld || undefined
        });
        setSummary(nextSummary);
        setActiveWorkspaceId(nextSummary.workspaceId);
        if (!nextSummary.loaded && nextSummary.error) {
          setErrorBanner(nextSummary.error);
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Failed to load graph summary');
      } finally {
        setLoading(false);
        setIsRefreshing(false);
      }
    },
    [bridge]
  );

  // Initial bootstrap: workspaces + editor document handshake
  useEffect(() => {
    let cancelled = false;
    const bootstrap = async (): Promise<void> => {
      try {
        const [wsList, rawDocText] = await Promise.all([
          bridge.request('workspaces.list', {}).catch(() => [] as WorkspaceInfo[]),
          bridge.surface === 'editor' && bridge.getInitialDocument
            ? bridge.getInitialDocument().catch(() => null)
            : Promise.resolve(null)
        ]);
        if (cancelled) return;
        setWorkspaces(wsList);
        const preferredWs = selectInitialWorkspaceId(wsList);
        await loadWorkspaceGraph(preferredWs, rawDocText);
      } catch (err) {
        if (!cancelled) {
          setErrorBanner(err instanceof Error ? err.message : 'Initialization error');
          setLoading(false);
        }
      }
    };
    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [bridge, loadWorkspaceGraph]);

  // Host events subscription
  useEffect(() => {
    return bridge.onEvent((event) => {
      if (event.type === 'theme.changed') {
        applyThemeMode(event.mode);
      } else if (event.type === 'graph.updated') {
        const switchedWorkspace = event.workspaceId !== activeWorkspaceIdRef.current;
        if (switchedWorkspace) {
          setSavedView(null);
          setFeatureId(null);
      setDrawnUnitIds([]);
          setSelectedNodeId(null);
          setNodeDetail(null);
          setDagFocusNodeId(null);
          setDagTargetNodeId(null);
          setDagCommunityId(null);
          setBackStack([]);
          setActiveLanguage(null);
          setActiveFolder(null);
          setPinnedNodes([]);
          void bridge
            .request('workspaces.list', {})
            .then((wsList) => setWorkspaces(wsList))
            .catch(() => {
              // Keep existing workspace list if refresh fails
            });
        }
        if (event.summary && !activeLanguageRef.current && !activeFolderRef.current) {
          setSummary(event.summary);
          setActiveWorkspaceId(event.workspaceId);
          setErrorBanner(event.summary.loaded ? null : event.summary.error ?? null);
        } else {
          void loadWorkspaceGraph(
            event.workspaceId,
            null,
            switchedWorkspace ? { language: null, folder: null } : undefined
          );
        }
      } else if (event.type === 'cursor.focus' && event.matchedNodeId) {
        setSelectedNodeId(event.matchedNodeId);
        setDagFocusNodeId(event.matchedNodeId);
      } else if (event.type === 'approvals.changed') {
        setApprovals(event.approvals);
      } else if (event.type === 'graph.navigate' && event.payload.savedId) {
        openSavedRef.current(event.payload.savedId);
      } else if (event.type === 'graph.navigate') {
        const nav = event.payload;
        const nextLang = nav.language !== undefined ? nav.language : activeLanguageRef.current;
        const nextFolder = nav.folder !== undefined ? nav.folder : activeFolderRef.current;
        const filterChanged =
          (nav.language !== undefined && nav.language !== activeLanguageRef.current) ||
          (nav.folder !== undefined && nav.folder !== activeFolderRef.current);

        if (nav.language !== undefined) setActiveLanguage(nav.language);
        if (nav.folder !== undefined) setActiveFolder(nav.folder);

        if (nav.lens) setActiveLens(nav.lens);
        if (nav.featureId) {
          setActiveLens('features');
          setFeatureId(nav.featureId);
          setDrawnUnitIds([nav.featureId]);
        }
        if (nav.dagMode) setDagMode(nav.dagMode);
        if (nav.communityId !== undefined) {
          setDagCommunityId(nav.communityId || null);
        }
        if (nav.targetNodeId !== undefined) setDagTargetNodeId(nav.targetNodeId || null);

        if (nav.nodeId) {
          setSelectedNodeId(nav.nodeId);
          setDagFocusNodeId(nav.nodeId);
        }

        if (nav.workspaceId && nav.workspaceId !== activeWorkspaceIdRef.current) {
          setPinnedNodes([]);
          setBackStack([]);
          if (!nav.nodeId) {
            setSelectedNodeId(null);
            setNodeDetail(null);
            setDagFocusNodeId(null);
          }
          void loadWorkspaceGraph(nav.workspaceId, null, {
            language: nextLang,
            folder: nextFolder
          });
        } else if (filterChanged) {
          void loadWorkspaceGraph(activeWorkspaceIdRef.current || undefined, null, {
            language: nextLang,
            folder: nextFolder
          });
        }

        showToast(nav.note || 'Focused from chat');
      }
    });
  }, [bridge, loadWorkspaceGraph, showToast]);

  // Load NodeDetail whenever selectedNodeId changes
  useEffect(() => {
    if (!selectedNodeId) {
      setNodeDetail(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    void bridge
      .request('graph.nodeDetail', {
        workspaceId: activeWorkspaceId || undefined,
        id: selectedNodeId
      })
      .then((detail) => {
        if (!cancelled) setNodeDetail(detail);
      })
      .catch(() => {
        if (!cancelled) setNodeDetail(null);
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [bridge, activeWorkspaceId, selectedNodeId]);

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    setErrorBanner(null);
    try {
      await bridge.request('graph.reload', {
        workspaceId: activeWorkspaceId || undefined
      });
      await loadWorkspaceGraph(activeWorkspaceId || undefined);
      showToast('Graph reloaded');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to reload graph');
      setIsRefreshing(false);
    }
  }, [bridge, activeWorkspaceId, loadWorkspaceGraph, showToast]);

  const handleSync = useCallback(
    async (mode: 'update' | 'extract') => {
      setIsSyncing(true);
      setErrorBanner(null);
      try {
        const res = await bridge.request('graph.sync', {
          workspaceId: activeWorkspaceId || undefined,
          mode
        });
        if (!res.ok) {
          const msg = res.error ?? `graphify ${mode} failed`;
          setErrorBanner(msg);
          showToast(msg);
          return;
        }
        await loadWorkspaceGraph(activeWorkspaceId || undefined);
        void bridge
          .request('workspaces.list', {})
          .then((wsList) => setWorkspaces(wsList))
          .catch(() => {});
        const count = res.summary?.stats.nodes;
        const sec = (res.durationMs / 1000).toFixed(1);
        showToast(
          `Synced via ${res.command} (${sec}s${typeof count === 'number' ? `, ${count.toLocaleString()} nodes` : ''})`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to run graphify sync';
        setErrorBanner(msg);
        showToast(msg);
      } finally {
        setIsSyncing(false);
      }
    },
    [bridge, activeWorkspaceId, loadWorkspaceGraph, showToast]
  );

  const collectView = useCallback(
    (): SavedView => ({
      lens: activeLens === 'saved' ? 'features' : activeLens,
      language: activeLanguageRef.current,
      folder: activeFolderRef.current,
      featureId,
      drawnUnitIds,
      selectedNodeId,
      dagMode,
      dagFocusNodeId,
      dagStartIds,
      dagTargetNodeId,
      dagCommunityId,
      pinned: pinnedNodes,
      flow: activeLens === 'flow' ? (flowViewRef.current?.() ?? null) : null,
      cards: activeLens === 'dag' ? (cardsViewRef.current?.() ?? null) : null
    }),
    [featureId, drawnUnitIds, selectedNodeId, dagMode, dagFocusNodeId, dagStartIds, dagTargetNodeId, dagCommunityId, pinnedNodes, chosenLens, summary]
  );

  // Opening a saved view puts back the project, the lens and every pick, then each lens's own state.
  const applySaved = useCallback(
    (workspaceId: string, entry: SavedViewEntry) => {
      const v = entry.view;
      setActiveLens(v.lens);
      setFeatureId(v.featureId);
      setDrawnUnitIds(v.drawnUnitIds ?? []);
      setSelectedNodeId(v.selectedNodeId);
      setDagMode(v.dagMode);
      setDagFocusNodeId(v.dagFocusNodeId);
      setDagStartIds(v.dagStartIds ?? []);
      setDagTargetNodeId(v.dagTargetNodeId);
      setDagCommunityId(v.dagCommunityId);
      setPinnedNodes(v.pinned ?? []);
      const token = Date.now();
      setFlowRestore(v.flow ? { token, state: v.flow } : null);
      setCardsRestore(v.cards ? { token, state: v.cards } : null);
      setSavedView({ id: entry.id, name: entry.name, memo: entry.memo });
      const filtersChanged = v.language !== activeLanguageRef.current || v.folder !== activeFolderRef.current;
      setActiveLanguage(v.language);
      setActiveFolder(v.folder);
      if (workspaceId !== activeWorkspaceIdRef.current || filtersChanged) {
        void loadWorkspaceGraph(workspaceId, null, { language: v.language, folder: v.folder });
      }
    },
    [loadWorkspaceGraph]
  );
  // Opens in its own project, or its projects merged again; the list of projects learns a new merge.
  openSavedRef.current = (id: string, edit = false) => {
    void bridge
      .request('views.open', { id })
      .then(async ({ workspaceId, entry }) => {
        if (!workspacesRef.current.some((w) => w.id === workspaceId)) {
          setWorkspaces(await bridge.request('workspaces.list', {}));
        }
        applySaved(workspaceId, entry);
        setEditingSaved(edit ? { id: entry.id, name: entry.name, memo: entry.memo } : null);
        showToast(edit ? `"${entry.name}"을 열었습니다. 바꾼 뒤 위의 「변경 저장」을 누르세요` : `"${entry.name}"을 열었습니다`);
      })
      .catch((err) => showToast(err instanceof Error ? err.message : '저장한 화면을 열지 못했습니다'));
  };

  // Merging keeps what was picked: the same code, domain and folder, as the merged view names them.
  const handleMerge = useCallback(
    async (workspaceIds: string[]) => {
      const from = activeWorkspaceIdRef.current;
      const picked = {
        featureId,
        drawnUnitIds,
        selectedNodeId,
        dagFocusNodeId,
        dagStartIds,
        dagTargetNodeId,
        pinnedNodes,
        language: activeLanguageRef.current,
        folder: activeFolderRef.current
      };
      const { id } = await bridge.request('workspaces.merge', { workspaceIds });
      setSavedView(null);
      setWorkspaces(await bridge.request('workspaces.list', {}));
      const nodeIds = [picked.selectedNodeId, picked.dagFocusNodeId, picked.dagTargetNodeId, ...picked.dagStartIds, ...picked.pinnedNodes.map((p) => p.id)];
      const unitIds = [picked.featureId, ...picked.drawnUnitIds];
      const carried = await bridge
        .request('workspaces.carry', {
          from,
          to: id,
          nodeIds: [...new Set(nodeIds.filter((v): v is string => Boolean(v)))],
          unitIds: [...new Set(unitIds.filter((v): v is string => Boolean(v)))],
          folder: picked.folder
        })
        .catch(() => null);
      const node = (old: string | null): string | null => (old && carried?.nodes[old]) || null;
      const unit = (old: string | null): string | null => (old && carried?.units[old]) || null;
      setFeatureId(unit(picked.featureId));
      setDrawnUnitIds(picked.drawnUnitIds.map(unit).filter((v): v is string => Boolean(v)));
      setSelectedNodeId(node(picked.selectedNodeId));
      setDagFocusNodeId(node(picked.dagFocusNodeId));
      setDagStartIds(picked.dagStartIds.map(node).filter((v): v is string => Boolean(v)));
      setDagTargetNodeId(node(picked.dagTargetNodeId));
      // Communities are numbered anew in a merged view.
      setDagCommunityId(null);
      setPinnedNodes(picked.pinnedNodes.flatMap((p) => (node(p.id) ? [{ ...p, id: node(p.id)! }] : [])));
      const folder = carried?.folder ?? null;
      setActiveLanguage(picked.language);
      setActiveFolder(folder);
      void loadWorkspaceGraph(id, null, { language: picked.language, folder });
    },
    [bridge, featureId, drawnUnitIds, selectedNodeId, dagFocusNodeId, dagStartIds, dagTargetNodeId, pinnedNodes, loadWorkspaceGraph]
  );

  const handleSelectWorkspace = useCallback(
    (wsId: string) => {
      setSavedView(null);
      setFeatureId(null);
      setDrawnUnitIds([]);
      setSelectedNodeId(null);
      setDagFocusNodeId(null);
      setDagTargetNodeId(null);
      setDagCommunityId(null);
      setBackStack([]);
      setActiveLanguage(null);
      setActiveFolder(null);
      setPinnedNodes([]);
      void loadWorkspaceGraph(wsId, null, { language: null, folder: null });
    },
    [loadWorkspaceGraph]
  );

  const handleChangeLanguage = useCallback(
    (lang: string | null) => {
      setSelectedNodeId(null);
      setDagFocusNodeId(null);
      setDagCommunityId(null);
      setBackStack([]);
      setActiveLanguage(lang);
      void loadWorkspaceGraph(activeWorkspaceId || undefined, null, {
        language: lang,
        folder: activeFolderRef.current
      });
    },
    [activeWorkspaceId, loadWorkspaceGraph]
  );

  const handleChangeFolder = useCallback(
    (fld: string | null) => {
      setSelectedNodeId(null);
      setDagFocusNodeId(null);
      setDagCommunityId(null);
      setBackStack([]);
      setActiveFolder(fld);
      void loadWorkspaceGraph(activeWorkspaceId || undefined, null, {
        language: activeLanguageRef.current,
        folder: fld
      });
    },
    [activeWorkspaceId, loadWorkspaceGraph]
  );

  const handleSearchQuery = useCallback(
    async (query: string): Promise<SearchHit[]> => {
      const res = await bridge.request('graph.search', {
        workspaceId: activeWorkspaceId || undefined,
        query,
        language: activeLanguage || undefined,
        folder: activeFolder || undefined,
        limit: 18
      });
      return res.hits;
    },
    [bridge, activeWorkspaceId, activeLanguage, activeFolder]
  );

  const handleSelectSearchHit = useCallback(
    (hit: SearchHit) => {
      // These two draw what was picked; the details would only cover it.
      setSelectedNodeId(chosenLens === 'dag' || chosenLens === 'flow' ? null : hit.id);
      setDagFocusNodeId(hit.id);
      setDagMode((mode) => (mode === 'community' ? 'ego' : mode));
    },
    [chosenLens]
  );

  const handleOpenEditor = useCallback(
    async (sourceFile: string, line?: number) => {
      try {
        const res = await bridge.request('editor.open', {
          workspaceId: activeWorkspaceId || undefined,
          sourceFile,
          line
        });
        if (!bridge.capabilities.lineJump) {
          showToast(
            res.note ??
              `Opened ${sourceFile}${line ? ` (line ${line} copied — exact line jump unavailable in ${bridge.hostKind})` : ''}`
          );
        } else if (res.note) {
          showToast(res.note);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Unable to open file in editor');
      }
    },
    [bridge, activeWorkspaceId, showToast]
  );

  const openEditor = useCallback((file: string, line?: number) => void handleOpenEditor(file, line), [handleOpenEditor]);

  const handleRegisterExport = useCallback((fn: (() => Promise<void>) | null) => {
    exportFnRef.current = fn;
    setCanExport(Boolean(fn));
  }, []);

  const handleTriggerExport = useCallback(() => {
    if (exportFnRef.current) {
      void exportFnRef.current();
    }
  }, []);

  const openInDag = useCallback((nodeId: string, mode: SubgraphMode = 'ego') => {
    setDagFocusNodeId(nodeId);
    setDagMode(mode);
    setActiveLens('dag');
  }, []);

  const openFlow = useCallback((nodeId: string) => {
    setSelectedNodeId(null);
    setDagFocusNodeId(nodeId);
    setActiveLens('flow');
  }, []);

  // A graph file opened on its own has no project to split into features.
  const activeLens: ActiveLens =
    chosenLens === 'features' && summary?.workspaceId.startsWith('document:') ? 'flow' : chosenLens;
  const showsFeatures =
    activeLens === 'features' &&
    Boolean(summary && (summary.loaded || summary.workspaceId.startsWith('merged:')));

  return (
    <div ref={shellRef} className="gs-shell">
      <TopBar
        saveMenu={
          summary?.loaded && !summary.workspaceId.startsWith('document:') && activeLens !== 'saved' ? (
            <SaveMenu
              bridge={bridge}
              workspaceId={summary.workspaceId}
              isCompact={isCompact}
              current={savedView}
              defaultName={`${{ features: '기능', flow: '흐름', dag: 'Call Flow', radar: 'Radar', saved: '' }[activeLens]}${nodeDetail?.label ? `: ${nodeDetail.label}` : ''}`}
              collectView={collectView}
              onShowAll={() => setActiveLens('saved')}
              onSaved={setSavedView}
              onToast={showToast}
            />
          ) : null
        }
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspaceId}
        onSelectWorkspace={handleSelectWorkspace}
        capabilities={bridge.capabilities}
        summary={summary}
        activeLens={activeLens}
        onChangeLens={(lens) => {
          // A saved view's opened steps and cards are put back once, not every time its tab comes back.
          setFlowRestore(null);
          setCardsRestore(null);
          setActiveLens(lens);
        }}
        onRefresh={() => void handleRefresh()}
        onSync={(mode) => void handleSync(mode)}
        onOpenWindow={
          bridge.openWindow &&
          (() => {
            bridge.openWindow?.(activeWorkspaceId).catch((err) =>
              showToast(err instanceof Error ? err.message : 'Could not open the window')
            );
          })
        }
        onMerge={handleMerge}
        onToast={showToast}
        onToggleTools={
          summary?.loaded && !summary.workspaceId.startsWith('document:') ? () => setToolsOpen((prev) => !prev) : undefined
        }
        toolsOpen={toolsOpen}
        onExport={activeLens === 'dag' ? handleTriggerExport : undefined}
        exportLabel="SVG"
        canExport={canExport}
        onSearchQuery={handleSearchQuery}
        onSelectSearchHit={handleSelectSearchHit}
        activeLanguage={activeLanguage}
        activeFolder={activeFolder}
        onChangeLanguage={handleChangeLanguage}
        onChangeFolder={handleChangeFolder}
        isRefreshing={isRefreshing}
        isSyncing={isSyncing}
        isCompact={isCompact}
      />

      <ApprovalBar
        approvals={approvals}
        onAnswer={async (token, allow) => {
          try {
            await bridge.request('approvals.answer', { token, allow });
          } catch (err) {
            showToast(err instanceof Error ? err.message : '답하지 못했습니다');
          }
          setApprovals((prev) => prev.filter((item) => item.token !== token));
        }}
      />

      {errorBanner && !(showsFeatures && !summary?.loaded) && (
        <ErrorBanner
          error={errorBanner}
          onRetry={() => void handleRefresh()}
          onDismiss={() => setErrorBanner(null)}
        />
      )}

      {editingSaved && (
        <SavedEditBar
          name={editingSaved.name}
          canSave={activeLens !== 'saved' && Boolean(summary?.loaded)}
          onCancel={() => openSavedRef.current(editingSaved.id)}
          onSave={async () => {
            if (!summary) return;
            try {
              const { id, warnings } = await bridge.request('views.save', { workspaceId: summary.workspaceId, id: editingSaved.id, name: editingSaved.name, memo: editingSaved.memo, view: collectView() });
              setSavedView({ id, name: editingSaved.name, memo: editingSaved.memo });
              setEditingSaved(null);
              showToast(warnings?.length ? `변경을 저장했습니다. ${warnings.join(' ')}` : `「${editingSaved.name}」에 변경을 저장했습니다`);
            } catch (err) {
              showToast(err instanceof Error ? err.message : '변경을 저장하지 못했습니다');
            }
          }}
        />
      )}

      <main className="gs-main">
        {activeLens === 'saved' ? (
          <SavedLens
            bridge={bridge}
            currentId={savedView?.id ?? null}
            onOpen={(id) => openSavedRef.current(id)}
            onEdit={(id) => openSavedRef.current(id, true)}
            onChanged={(id, info) => {
              if (savedView?.id === id) setSavedView(info ? { id, name: info.name, memo: info.memo } : null);
              if (editingSaved?.id === id) setEditingSaved(info ? { id, name: info.name, memo: info.memo } : null);
            }}
            onToast={showToast}
            orphans={orphans}
            onRemoveOrphan={removeOrphan}
          />
        ) : (
          <>
        {/* Reads its own small files, so it works even when a merged map would be too large. */}
        {!loading && summary && showsFeatures && (
          <FeatureLens
            key={summary.workspaceId}
            bridge={bridge}
            workspaceId={summary.workspaceId}
            revision={summary}
            isCompact={isCompact}
            hasGraph={summary.loaded}
            selectedId={featureId}
            onSelect={(id) => {
              setFeatureId(id);
              setDrawnUnitIds(id ? [id] : []);
            }}
            onSelectNode={(id) => {
              setSelectedNodeId(id);
              setDagFocusNodeId(id);
            }}
            onOpenFlow={openFlow}
            onOpenEditor={(file, line) => void handleOpenEditor(file, line)}
          />
        )}
        {loading ? (
          <LoadingView />
        ) : showsFeatures && !summary?.loaded ? null : !summary || !summary.loaded ? (
          <EmptyGraphView
            title={summary?.error ? '그래프를 열지 못했습니다' : undefined}
            showsCommand={!summary?.error}
            message={
              summary?.error ??
              'No graphify-out/graph.json found for this workspace. Generate one using:'
            }
            onRefresh={() => void handleRefresh()}
            onRunScan={summary?.error && summary.workspaceId.startsWith('merged:') ? undefined : () => void handleSync('extract')}
            isSyncing={isSyncing}
          />
        ) : (
          <>
            {activeLens === 'flow' && (
              <FlowLens
                bridge={bridge}
                workspaceId={summary.workspaceId}
                revision={summary}
                nodeId={dagFocusNodeId}
                selectedId={selectedNodeId}
                onStart={openFlow}
                onSelectNode={setSelectedNodeId}
                onOpenEditor={(file, line) => void handleOpenEditor(file, line)}
                onRegisterView={registerFlowView}
                restore={flowRestore}
                notes={notes}
                onSetNote={setNote}
              />
            )}

            {activeLens === 'dag' && (
              <CardLens
                bridge={bridge}
                workspaceId={summary.workspaceId}
                summary={summary}
                mode={dagMode}
                onChangeMode={setDagMode}
                focusNodeId={dagFocusNodeId}
                onChangeFocusNode={(id) => {
                  setDagStartIds([]);
                  setDagFocusNodeId(id);
                }}
                startIds={dagStartIds}
                onChangeStartIds={setDagStartIds}
                externalTargetNodeId={dagTargetNodeId}
                unitIds={drawnUnitIds}
                onChangeUnitIds={setDrawnUnitIds}
                communityId={dagCommunityId}
                onChangeCommunityId={setDagCommunityId}
                onSelectNode={setSelectedNodeId}
                onOpenEditor={openEditor}
                onRegisterExport={handleRegisterExport}
                onToast={showToast}
                onRegisterView={registerCardsView}
                restore={cardsRestore}
                notes={notes}
                onSetNote={setNote}
              />
            )}

            {activeLens === 'radar' && (
              <RadarLens
                bridge={bridge}
                workspaceId={summary.workspaceId}
                summary={summary}
                language={activeLanguage}
                folder={activeFolder}
                onInspectInDag={(nodeId, mode) => openInDag(nodeId, mode ?? 'ego')}
                onOpenCommunityInDag={(cid) => {
                  setDagCommunityId(cid);
                  setDagMode('community');
                  setActiveLens('dag');
                }}
                onShowFlow={openFlow}
                onSearchFile={(filePath) => {
                  void handleSearchQuery(filePath).then((hits) => {
                    if (hits[0]) {
                      openInDag(hits[0].id, 'ego');
                    } else {
                      showToast(`No symbol indexed for ${filePath}`);
                    }
                  });
                }}
                onToast={showToast}
              />
            )}

            <InspectorDrawer
              bridge={bridge}
              workspaceId={summary.workspaceId}
              language={activeLanguage}
              folder={activeFolder}
              detail={nodeDetail}
              loading={detailLoading}
              capabilities={bridge.capabilities}
              isPinned={nodeDetail ? pinnedIds.has(nodeDetail.id) : false}
              onTogglePin={togglePinNode}
              onClose={() => setSelectedNodeId(null)}
              onOpenEditor={(file, line) => void handleOpenEditor(file, line)}
              onBlastRadius={(nodeId) => openInDag(nodeId, 'blast')}
              onShowFlow={openFlow}
              onSelectNeighbor={(id) => {
                setBackStack((prev) => pushSpot(prev, { selected: selectedNodeId, focus: dagFocusNodeId, label: nodeDetail?.label ?? '' }));
                setSelectedNodeId(id);
                setDagFocusNodeId(id);
              }}
              back={backStack.length ? backStack[backStack.length - 1].label || '이전 코드' : null}
              onBack={() => {
                const { spot, rest } = popSpot(backStack);
                if (!spot) return;
                setBackStack(rest);
                setSelectedNodeId(spot.selected);
                setDagFocusNodeId(spot.focus);
              }}
              onToast={showToast}
              note={nodeDetail ? (notes[nodeDetail.id]?.text ?? '') : ''}
              comment={nodeDetail && nodeComment?.id === nodeDetail.id ? nodeComment.text : null}
              onSetNote={setNote}
            />

            <PinBasketBar
              bridge={bridge}
              workspaceId={summary.workspaceId}
              pinnedNodes={pinnedNodes}
              language={activeLanguage}
              folder={activeFolder}
              onRemove={removePinnedNode}
              onClear={clearPinnedNodes}
              onDrawTogether={(ids) => {
                setActiveLens('dag');
                setDagMode((mode) => (mode === 'blast' ? 'blast' : 'ego'));
                setDagStartIds(ids);
                setDagFocusNodeId(ids[0] ?? null);
              }}
              onSelectNode={(id) => {
                setSelectedNodeId(id);
                setDagFocusNodeId(id);
              }}
              onToast={showToast}
            />

            {toolsOpen && !summary.workspaceId.startsWith('document:') && (
              <ToolsPanel
                bridge={bridge}
                workspaceId={summary.workspaceId}
                selected={nodeDetail}
                onSearch={handleSearchQuery}
                onOpenEditor={(file, line) => void handleOpenEditor(file, line)}
                onNamed={() => void handleRefresh()}
                onToast={showToast}
                onClose={() => setToolsOpen(false)}
              />
            )}
          </>
        )}
          </>
        )}
      </main>

      <AnswerWindow bridge={bridge} onToast={showToast} />
      <Tooltips />
      {toast && (
        <div className="gs-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
