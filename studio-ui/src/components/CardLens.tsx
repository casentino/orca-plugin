// The call drawing. Cards are files; lines run from a method or address in one to what it calls in another.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CardsResult, FeatureList, GraphSummary, HostBridge, SubgraphMode } from './../protocol';
import { Background, Controls, MiniMap, ReactFlow, type ReactFlowInstance } from '@xyflow/react';
import { ArrowLeft, Maximize2 } from 'lucide-react';
import { CARD_WIDTH, edgesOf, layerColor, layoutCards, wayThrough, type CardNode } from '../utils/cardLayout.js';
import { serializeCardsToSvg } from '../utils/exportHelpers.js';
import { ChatTransferMenu } from './ChatTransferMenu.js';
import { BesideEdge, FileCardNode } from './FileCardNode.js';

const nodeTypes = { file: FileCardNode };
const edgeTypes = { beside: BesideEdge };
// Below this, rows can no longer be read, so the drawing is moved around instead of shrunk.
const READABLE = 0.8;

const MODES = [
  ['community', '도메인', '도메인이나 지면 하나에서 중요한 파일들이 서로 어떻게 부르는지 봅니다.'],
  ['ego', '앞뒤 흐름', '고른 코드나 파일을 부르는 쪽(왼쪽)과 그것이 부르는 쪽(오른쪽)을 봅니다.'],
  ['blast', '영향 범위', '고른 코드를 고치면 영향을 받을 수 있는 곳을 API 주소까지 거슬러 봅니다.'],
  ['path', '둘 사이', '두 코드가 어떻게 이어지는지 가장 짧은 길을 찾습니다.']
] as const;

interface CardLensProps {
  bridge: HostBridge;
  workspaceId: string;
  summary: GraphSummary;
  mode: SubgraphMode;
  onChangeMode: (mode: SubgraphMode) => void;
  focusNodeId: string | null;
  onChangeFocusNode: (nodeId: string) => void;
  externalTargetNodeId?: string | null;
  /** The domain last looked at in the features tab. */
  unitId: string | null;
  onChangeUnitId: (unitId: string) => void;
  /** A group of closely linked code, when Risk Radar or an agent asked for one. */
  communityId: string | null;
  onChangeCommunityId: (communityId: string | null) => void;
  onSelectNode: (nodeId: string) => void;
  onOpenEditor: (sourceFile: string, line?: number) => void;
  onRegisterExport: (fn: (() => Promise<void>) | null) => void;
  onToast: (message: string) => void;
}

export function CardLens({
  bridge, workspaceId, summary, mode, onChangeMode, focusNodeId, onChangeFocusNode, externalTargetNodeId, unitId, onChangeUnitId,
  communityId, onChangeCommunityId, onSelectNode, onOpenEditor, onRegisterExport, onToast
}: CardLensProps) {
  const [depth, setDepth] = useState<number | null>(null);
  const [includeInferred, setIncludeInferred] = useState(true);
  const [targetNodeId, setTargetNodeId] = useState<string>(externalTargetNodeId ?? '');
  const [units, setUnits] = useState<FeatureList | null>(null);
  const [unitsAsked, setUnitsAsked] = useState(false);
  const [found, setFound] = useState<{ drawing: string; result: CardsResult | null } | null>(null);
  const [nodes, setNodes] = useState<CardNode[]>([]);
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<string[]>([]);
  const [hovered, setHovered] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [trail, setTrail] = useState<string[]>([]);
  const flowRef = useRef<ReactFlowInstance<CardNode> | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  // Opening more of the same drawing must not throw the view back to the start.
  const framedRef = useRef('');

  useEffect(() => {
    let stale = false;
    setUnitsAsked(false);
    setTrail([]);
    if (workspaceId.startsWith('document:')) {
      setUnits(null);
      setUnitsAsked(true);
      return;
    }
    bridge
      .request('features.list', { workspaceId })
      .then((list) => !stale && setUnits(list))
      .catch(() => !stale && setUnits(null))
      .finally(() => !stale && setUnitsAsked(true));
    return () => {
      stale = true;
    };
  }, [bridge, workspaceId]);

  useEffect(() => {
    if (externalTargetNodeId) setTargetNodeId(externalTargetNodeId);
  }, [externalTargetNodeId]);

  const choices = useMemo(() => {
    const own = (units?.units ?? []).filter((unit) => unit.kind !== 'shared');
    return own.length ? own : (units?.units ?? []);
  }, [units]);
  const shownUnit = communityId ? null : (choices.find((unit) => unit.id === unitId)?.id ?? [...choices].sort((a, b) => b.entries - a.entries || b.files - a.files)[0]?.id ?? null);
  const shownCommunity = communityId ?? (shownUnit ? null : (summary.communities[0]?.id ?? null));
  const focusId = focusNodeId ?? summary.defaultFocusNodeId ?? summary.gods[0]?.id ?? '';
  const about = mode === 'community' ? `${shownUnit}|${shownCommunity}` : mode === 'path' ? `${focusId}|${targetNodeId}` : `${focusId}|${depth}`;
  const drawing = `${workspaceId}|${mode}|${about}`;
  const result = found?.result ?? null;
  // The last drawing stays up until the next one is ready, but is not laid out as if it were that one.
  const current = found?.drawing === drawing;

  useEffect(() => {
    setOpened(new Set());
    setExpanded([]);
    setHovered(null);
  }, [drawing]);

  useEffect(() => {
    if (mode === 'community' && !unitsAsked) return;
    let stale = false;
    setLoading(true);
    bridge
      .request('graph.cards', {
        workspaceId, mode, includeInferred, expanded,
        ...(mode === 'community' ? { unitId: shownUnit ?? undefined, communityId: shownCommunity ?? undefined } : { nodeId: focusId, targetNodeId: mode === 'path' ? targetNodeId : undefined, depth: depth ?? undefined })
      })
      .then((next) => {
        if (stale) return;
        setFound({ drawing, result: next });
        if (!next?.cards.length) setNodes([]);
      })
      .catch((err) => !stale && onToast(err instanceof Error ? err.message : '그림을 만들지 못했습니다'))
      .finally(() => !stale && setLoading(false));
    return () => {
      stale = true;
    };
  }, [bridge, workspaceId, summary, mode, focusId, targetNodeId, shownUnit, shownCommunity, depth, includeInferred, expanded, unitsAsked, drawing, onToast]);

  const center = useCallback(
    (id: string) => {
      if (mode !== 'community' && focusId && focusId !== id) setTrail((prev) => [...prev.slice(-30), focusId]);
      onChangeFocusNode(id);
      if (mode !== 'ego' && mode !== 'blast') onChangeMode('ego');
    },
    [mode, focusId, onChangeFocusNode, onChangeMode]
  );

  const frame = useCallback((placed: CardNode[], whole: boolean) => {
    const stage = stageRef.current;
    const flow = flowRef.current;
    if (!stage || !flow || !placed.length) return;
    const { clientWidth: width, clientHeight: height } = stage;
    const left = Math.min(...placed.map((n) => n.position.x));
    const top = Math.min(...placed.map((n) => n.position.y));
    const right = Math.max(...placed.map((n) => n.position.x + CARD_WIDTH));
    const bottom = Math.max(...placed.map((n) => n.position.y + (n.height ?? 0)));
    const fit = Math.min(1, (width - 48) / (right - left), (height - 48) / (bottom - top));
    if (whole || fit >= READABLE) {
      void flow.setViewport({ zoom: fit, x: (width - (left + right) * fit) / 2, y: (height - (top + bottom) * fit) / 2 }, { duration: whole ? 200 : 0 });
      return;
    }
    const zoom = width < 620 ? READABLE : 0.85;
    const start = placed.find((n) => n.data.card.focus);
    // Along a side that does not fit, the picked card is in the middle; without one, reading starts at the top left.
    const along = (from: number, to: number, size: number, middle: number | null) => {
      if ((to - from) * zoom <= size - 48) return (size - (from + to) * zoom) / 2;
      if (middle === null) return 24 - from * zoom;
      return Math.min(24 - from * zoom, Math.max(size - 24 - to * zoom, size / 2 - middle * zoom));
    };
    void flow.setViewport({
      zoom,
      x: along(left, right, width, start ? start.position.x + CARD_WIDTH / 2 : null),
      y: along(top, bottom, height, start ? start.position.y + (start.height ?? 0) / 2 : null)
    });
  }, []);

  const toggleRows = useCallback((file: string) => {
    setOpened((prev) => {
      const next = new Set(prev);
      if (!next.delete(file)) next.add(file);
      return next;
    });
  }, []);
  const goFurther = useCallback((side: 'up' | 'down', file: string) => setExpanded((prev) => [...prev, `${side}:${file}`]), []);

  useEffect(() => {
    if (!result?.cards.length || !current) return;
    const ends = new Set(edgesOf(result, opened, null).flatMap((e) => [`${e.source}|${e.sourceHandle}`, `${e.target}|${e.targetHandle}`]));
    let stale = false;
    void layoutCards(result, opened).then((places) => {
      if (stale) return;
      const placed: CardNode[] = result.cards.map((card) => {
        const place = places.get(card.file) ?? { x: 0, y: 0, height: 120 };
        return {
          id: card.file, type: 'file', position: { x: place.x, y: place.y }, width: CARD_WIDTH, height: place.height,
          data: { card, open: opened.has(card.file), ends, lit: null, onHover: setHovered, onPick: onSelectNode, onCenter: center, onOpenEditor, onToggleRows: toggleRows, onFurther: goFurther }
        };
      });
      setNodes(placed);
      if (framedRef.current !== drawing) {
        framedRef.current = drawing;
        requestAnimationFrame(() => frame(placed, false));
      }
    });
    return () => {
      stale = true;
    };
  }, [result, current, opened, drawing, onSelectNode, center, onOpenEditor, toggleRows, goFurther, frame]);

  const lit = useMemo(() => (result && hovered ? wayThrough(result, hovered) : null), [result, hovered]);
  const shownNodes = useMemo(() => nodes.map((n) => (n.data.lit === lit ? n : { ...n, data: { ...n.data, lit } })), [nodes, lit]);
  const edges = useMemo(() => (result && nodes.length ? edgesOf(result, opened, lit) : []), [result, nodes.length, opened, lit]);

  const handleExport = useCallback(async () => {
    if (!result) return;
    const res = await bridge.saveExport({ filename: `graphify-${mode}.svg`, mimeType: 'image/svg+xml', content: serializeCardsToSvg(nodes, edgesOf(result, opened, null)), encoding: 'utf8' });
    if (res.saved) onToast(`graphify-${mode}.svg로 저장했습니다`);
  }, [bridge, mode, nodes, result, opened, onToast]);
  useEffect(() => {
    onRegisterExport(nodes.length ? handleExport : null);
    return () => onRegisterExport(null);
  }, [onRegisterExport, handleExport, nodes.length]);

  const candidates = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of summary.gods) map.set(g.id, g.label);
    for (const c of summary.communities) for (const n of c.topNodes) map.set(n.id, n.label);
    if (targetNodeId && !map.has(targetNodeId)) map.set(targetNodeId, '고른 코드');
    return [...map];
  }, [summary.gods, summary.communities, targetNodeId]);

  const layers = [...new Set((result?.cards ?? []).map((card) => card.layer).filter((layer): layer is string => Boolean(layer)))];
  const empty = !loading && result !== null && result.cards.length === 0;
  return (
    <div className="gs-canvas-stage">
      <div className="gs-lens-toolbar">
        <div className="gs-nav-tabs" role="tablist" aria-label="그림 종류">
          {MODES.map(([id, label, tip]) => (
            <button key={id} type="button" role="tab" data-tip={tip} aria-selected={mode === id} className="gs-tab" onClick={() => onChangeMode(id)}>
              {label}
            </button>
          ))}
        </div>

        {mode === 'community' && (
          <select
            data-tip="그릴 도메인이나 지면을 고릅니다."
            aria-label="그릴 도메인"
            className="gs-select"
            value={communityId ? `c:${communityId}` : shownUnit ? `u:${shownUnit}` : `c:${shownCommunity}`}
            onChange={(e) => {
              const value = e.target.value.slice(2);
              if (e.target.value.startsWith('u:')) {
                onChangeCommunityId(null);
                onChangeUnitId(value);
              } else onChangeCommunityId(value);
            }}
          >
            {(units?.areas ?? []).map((area) => {
              const inside = choices.filter((unit) => unit.area === area.id);
              return inside.length ? (
                <optgroup key={area.id} label={area.name}>
                  {inside.map((unit) => (
                    <option key={unit.id} value={`u:${unit.id}`}>
                      {unit.name}
                    </option>
                  ))}
                </optgroup>
              ) : null;
            })}
            {(communityId || !choices.length) &&
              summary.communities
                .filter((c) => !choices.length || c.id === communityId)
                .map((c) => (
                  <option key={c.id} value={`c:${c.id}`}>
                    {c.label}
                  </option>
                ))}
          </select>
        )}

        {(mode === 'ego' || mode === 'blast') && (
          <div className="gs-depth" role="group" aria-label="몇 파일 떨어진 곳까지">
            {trail.length > 0 && (
              <button
                type="button"
                className="gs-btn"
                data-tip="바로 전에 가운데 두었던 코드로 돌아갑니다."
                onClick={() => {
                  onChangeFocusNode(trail[trail.length - 1]);
                  setTrail((prev) => prev.slice(0, -1));
                }}
              >
                <ArrowLeft size={13} aria-hidden="true" />
                <span>이전</span>
              </button>
            )}
            <span>깊이</span>
            <button type="button" className="gs-chip" data-tip="한눈에 들어오는 만큼만 그립니다." aria-pressed={depth === null} onClick={() => setDepth(null)}>
              자동
            </button>
            {[1, 2, 3].map((d) => (
              <button key={d} type="button" className="gs-chip" data-tip={`파일을 ${d}번 건너간 곳까지 그립니다. 클수록 복잡해집니다.`} aria-pressed={depth === d} onClick={() => setDepth(d)}>
                {d}
              </button>
            ))}
          </div>
        )}

        {mode === 'path' && (
          <select data-tip="길을 찾을 도착 코드를 고릅니다." aria-label="도착 코드" className="gs-select" value={targetNodeId} onChange={(e) => setTargetNodeId(e.target.value)}>
            <option value="">도착 코드 고르기</option>
            {candidates.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        )}

        <button type="button" className="gs-chip" data-tip={includeInferred ? '이름으로 짐작한 호출도 점선으로 그리고 있습니다. 누르면 숨깁니다.' : '이름으로 짐작한 호출을 숨겼습니다. 누르면 다시 그립니다.'} aria-pressed={includeInferred} onClick={() => setIncludeInferred((v) => !v)}>
          추정 포함
        </button>

        <div className="gs-depth" style={{ marginInlineStart: 'auto' }}>
          {(mode !== 'community' || shownCommunity) && (
            <ChatTransferMenu
              bridge={bridge}
              workspaceId={workspaceId}
              packetRequest={{
                workspaceId, kind: 'subgraph', subgraphMode: mode, nodeId: mode === 'community' ? undefined : focusId || undefined,
                targetNodeId: mode === 'path' ? targetNodeId || undefined : undefined, communityId: mode === 'community' ? (shownCommunity ?? undefined) : undefined, depth: depth ?? result?.depth ?? 2
              }}
              defaultTemplate={mode === 'blast' ? 'refactor' : mode === 'path' ? 'trace' : 'explain'}
              onToast={onToast}
            />
          )}
          <button type="button" className="gs-btn" data-tip="그림 전체가 보이게 크기를 맞춥니다." onClick={() => frame(nodes, true)}>
            <Maximize2 size={13} aria-hidden="true" />
            <span>전체 보기</span>
          </button>
        </div>
      </div>

      <div className="gs-flow-viewport" ref={stageRef}>
        {loading && (
          <div className="gs-progress-pill" role="status" aria-live="polite">
            그리는 중…
          </div>
        )}
        {(empty || (!loading && !result)) && (
          <p className="gs-cards-empty">
            {mode === 'path' && !targetNodeId ? '도착 코드를 고르면 둘 사이를 그립니다.' : mode === 'path' ? '두 코드가 이어지지 않습니다.' : mode === 'community' ? '이 안에서는 파일끼리 부르는 곳을 찾지 못했습니다.' : '위쪽 검색창에서 API 주소, 함수, 파일을 찾아 고르세요.'}
          </p>
        )}
        <ReactFlow
          nodes={empty || !result ? [] : shownNodes}
          edges={empty ? [] : edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onInit={(instance) => {
            flowRef.current = instance;
          }}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          panOnScroll
          minZoom={0.15}
          maxZoom={1.6}
          proOptions={{ hideAttribution: true }}
          ariaLabelConfig={{ 'controls.zoomIn.ariaLabel': '크게 봅니다.', 'controls.zoomOut.ariaLabel': '작게 봅니다.', 'controls.fitView.ariaLabel': '그림 전체가 보이게 크기를 맞춥니다.' }}
        >
          <Background gap={20} size={1} color="var(--gs-border)" />
          <Controls showInteractive={false} />
          {nodes.length > 8 && <MiniMap pannable zoomable style={{ width: 130, height: 90, background: 'var(--gs-surface)', border: '1px solid var(--gs-border)' }} nodeColor={(n) => layerColor((n as CardNode).data.card.layer)} />}
        </ReactFlow>
        {result && result.cards.length > 0 && (
          <div className="gs-cards-legend">
            {layers.map((layer) => (
              <span key={layer}>
                <i style={{ background: layerColor(layer) }} />
                {layer}
              </span>
            ))}
            <span>
              파일 {result.cards.length}개{result.hidden > 0 && ` · 나머지 ${result.hidden}개는 생략`}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
