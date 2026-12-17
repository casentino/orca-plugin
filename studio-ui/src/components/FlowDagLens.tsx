import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  GraphSummary,
  HostBridge,
  SubgraphMode,
  SubgraphNode,
  SubgraphResult
} from './../protocol';
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  type Edge,
  type Node,
  type ReactFlowInstance
} from '@xyflow/react';
import ELK from 'elkjs/lib/elk.bundled.js';
import { Maximize2 } from 'lucide-react';
import { serializeDagToSvg } from '../utils/exportHelpers.js';
import { applyElkLayout, toFlowElements, type FlowNodeCardData } from '../utils/flowTransform.js';
import { ChatTransferMenu } from './ChatTransferMenu.js';
import { GraphNodeCard } from './GraphNodeCard.js';

const RELATION: Record<string, string> = {
  calls: '함수가 다른 함수를 부르는 연결',
  indirect_call: '함수를 값으로 넘겨서 실행하는 연결',
  contains: '파일이나 클래스 안에 들어 있는 관계',
  method: '클래스와 그 메서드의 관계',
  defines: '안에서 정의하는 관계',
  declares: '선언하는 관계',
  imports: '파일이나 코드를 import하는 관계',
  imports_from: '다른 파일에서 이름을 가져오는 관계',
  re_exports: '가져온 것을 다시 내보내는 관계',
  references: '이름을 언급하는 관계',
  uses: '사용하는 관계',
  inherits: '상속 관계',
  extends: '상속 관계',
  implements: '인터페이스를 구현하는 관계',
  rationale_for: '코드를 설명하는 주석과의 관계',
  routes_to: 'API 주소에서 처리 코드로 가는 연결',
  queries: 'DB를 조회하거나 저장하는 연결',
  depends_on: '먼저 실행되는 의존성',
  calls_api: '다른 서버를 HTTP로 부르는 연결'
};

const elk = new ELK();
const nodeTypes = { graphNodeCard: GraphNodeCard };

interface FlowDagLensProps {
  bridge: HostBridge;
  workspaceId: string;
  summary: GraphSummary;
  language?: string | null;
  folder?: string | null;
  mode: SubgraphMode;
  onChangeMode: (mode: SubgraphMode) => void;
  focusNodeId: string | null;
  onChangeFocusNode: (nodeId: string) => void;
  externalTargetNodeId?: string | null;
  communityId: string | null;
  onChangeCommunityId: (cid: string) => void;
  pinnedIds: Set<string>;
  onTogglePin: (nodeId: string, label: string) => void;
  onSelectNode: (nodeId: string) => void;
  onOpenEditor: (sourceFile: string, line?: number) => void;
  onRegisterExport: (fn: (() => Promise<void>) | null) => void;
  onToast: (message: string) => void;
}

export function FlowDagLens({
  bridge,
  workspaceId,
  summary,
  language,
  folder,
  mode,
  onChangeMode,
  focusNodeId,
  onChangeFocusNode,
  externalTargetNodeId,
  communityId,
  onChangeCommunityId,
  pinnedIds,
  onTogglePin,
  onSelectNode,
  onOpenEditor,
  onRegisterExport,
  onToast
}: FlowDagLensProps) {
  const [depth, setDepth] = useState<number>(2);
  const [includeInferred, setIncludeInferred] = useState(true);
  const [selectedRelations, setSelectedRelations] = useState<string[]>([]);
  const [targetNodeId, setTargetNodeId] = useState<string>(() => summary.gods[1]?.id ?? summary.gods[0]?.id ?? '');
  const [subgraph, setSubgraph] = useState<SubgraphResult | null>(null);
  const [flowNodes, setFlowNodes] = useState<Array<Node<FlowNodeCardData>>>([]);
  const [flowEdges, setFlowEdges] = useState<Edge[]>([]);
  const [isLayouting, setIsLayouting] = useState(false);
  const rfInstanceRef = useRef<ReactFlowInstance<Node<FlowNodeCardData>, Edge> | null>(null);
  const pinnedIdsRef = useRef(pinnedIds);
  pinnedIdsRef.current = pinnedIds;
  const onTogglePinRef = useRef(onTogglePin);
  onTogglePinRef.current = onTogglePin;

  useEffect(() => {
    setSelectedRelations([]);
    setTargetNodeId(summary.gods[1]?.id ?? summary.gods[0]?.id ?? '');
  }, [workspaceId, summary.gods]);

  useEffect(() => {
    if (externalTargetNodeId) {
      setTargetNodeId(externalTargetNodeId);
    }
  }, [externalTargetNodeId]);

  const effectiveFocusId =
    focusNodeId ?? summary.defaultFocusNodeId ?? summary.gods[0]?.id ?? '';
  const effectiveCommunityId = communityId ?? summary.communities[0]?.id ?? '';

  const communityColors = useMemo(() => {
    const out: Record<string, string> = {};
    for (const c of summary.communities) {
      out[c.id] = c.color;
    }
    return out;
  }, [summary.communities]);

  const availableRelations = useMemo(
    () =>
      Object.entries(summary.stats.relations)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 7)
        .map(([rel]) => rel),
    [summary.stats.relations]
  );

  const toggleRelation = (rel: string): void => {
    setSelectedRelations((prev) =>
      prev.includes(rel) ? prev.filter((item) => item !== rel) : [...prev, rel]
    );
  };

  useEffect(() => {
    let cancelled = false;

    const loadAndLayout = async (): Promise<void> => {
      setIsLayouting(true);
      try {
        const res = await bridge.request('graph.subgraph', {
          workspaceId,
          mode,
          nodeId: mode === 'community' ? undefined : effectiveFocusId || undefined,
          targetNodeId: mode === 'path' ? targetNodeId || undefined : undefined,
          communityId: mode === 'community' ? effectiveCommunityId || undefined : undefined,
          depth,
          relations: selectedRelations.length > 0 ? selectedRelations : undefined,
          includeInferred,
          maxNodes: 120,
          language: language || undefined,
          folder: folder || undefined
        });
        if (cancelled) return;
        setSubgraph(res);

        const bundle = toFlowElements(res, communityColors, {
          pinnedIds: pinnedIdsRef.current,
          onInspect: onSelectNode,
          onOpenEditor: (n: SubgraphNode) => {
            if (!n.sourceFile) return;
            const match = n.sourceLocation?.match(/(\d+)/);
            const line = match ? Number.parseInt(match[1], 10) : undefined;
            onOpenEditor(n.sourceFile, line);
          },
          onCenter: (id: string) => {
            onChangeFocusNode(id);
            if (mode === 'community') onChangeMode('ego');
          },
          onTogglePin: (id: string, label: string) => onTogglePinRef.current(id, label)
        });

        let positioned = bundle.nodes;
        if (bundle.nodes.length > 0) {
          try {
            const laidOut = await elk.layout(bundle.elkGraph);
            if (!cancelled) {
              positioned = applyElkLayout(bundle.nodes, laidOut);
            }
          } catch {
            // Fallback grid positions already populated by toFlowElements
          }
        }
        if (cancelled) return;
        setFlowNodes(positioned);
        setFlowEdges(bundle.edges);
        requestAnimationFrame(() => {
          void rfInstanceRef.current?.fitView({ padding: 0.16, duration: 200 });
        });
      } catch (err) {
        if (!cancelled) {
          onToast(err instanceof Error ? err.message : 'Failed to build subgraph');
        }
      } finally {
        if (!cancelled) setIsLayouting(false);
      }
    };

    void loadAndLayout();
    return () => {
      cancelled = true;
    };
  }, [
    bridge,
    workspaceId,
    mode,
    effectiveFocusId,
    targetNodeId,
    effectiveCommunityId,
    depth,
    selectedRelations,
    includeInferred,
    language,
    folder,
    communityColors,
    onSelectNode,
    onOpenEditor,
    onChangeFocusNode,
    onChangeMode,
    onToast
  ]);

  useEffect(() => {
    setFlowNodes((prev) =>
      prev.map((n) => ({
        ...n,
        data: {
          ...n.data,
          isPinned: pinnedIds.has(n.id)
        }
      }))
    );
  }, [pinnedIds]);

  const handleExportSvg = useCallback(async () => {
    const svg = serializeDagToSvg(flowNodes, flowEdges, `Graphify ${mode.toUpperCase()} DAG`);
    const res = await bridge.saveExport({
      filename: `graphify-${mode}-${workspaceId}.svg`,
      mimeType: 'image/svg+xml',
      content: svg,
      encoding: 'utf8'
    });
    if (res.saved) {
      onToast(`Exported graphify-${mode}-${workspaceId}.svg`);
    }
  }, [flowNodes, flowEdges, mode, bridge, workspaceId, onToast]);

  useEffect(() => {
    onRegisterExport(handleExportSvg);
    return () => onRegisterExport(null);
  }, [onRegisterExport, handleExportSvg]);

  const pathCandidates = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of summary.gods) map.set(g.id, g.label);
    for (const c of summary.communities) {
      for (const n of c.topNodes) map.set(n.id, n.label);
    }
    return Array.from(map.entries()).map(([id, label]) => ({ id, label }));
  }, [summary.gods, summary.communities]);

  return (
    <div className="gs-canvas-stage">
      <div className="gs-lens-toolbar">
        <div className="gs-nav-tabs" role="tablist" aria-label="DAG modes">
          {(
            [
              ['ego', 'Ego Graph', '고른 코드를 가운데 두고, 부르는 쪽과 불리는 쪽을 함께 봅니다.'],
              ['blast', 'Blast Radius', '고른 코드를 고치면 영향을 받을 수 있는 곳만 거슬러 봅니다.'],
              ['community', 'Community Drill-Down', '서로 많이 연결된 코드 묶음 하나의 안을 봅니다.'],
              ['path', 'Shortest Path', '두 코드가 어떻게 이어지는지 가장 짧은 길을 찾습니다.']
            ] as const
          ).map(([id, label, about]) => (
            <button
              key={id}
              type="button"
              role="tab"
              data-tip={about} aria-selected={mode === id}
              className="gs-tab"
              onClick={() => onChangeMode(id)}
            >
              {label}
            </button>
          ))}
        </div>

        {(mode === 'ego' || mode === 'blast') && (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} role="group" aria-label="Traversal depth">
            <span style={{ fontSize: 11, color: 'var(--gs-muted)' }}>Depth:</span>
            {[1, 2, 3].map((d) => (
              <button
                key={d}
                type="button"
                className="gs-chip"
                data-tip={`${d}단계 떨어진 코드까지 봅니다. 클수록 복잡해집니다.`} aria-pressed={depth === d}
                onClick={() => setDepth(d)}
              >
                {d}
              </button>
            ))}
          </div>
        )}

        {mode === 'community' && (
          <select
            data-tip="안을 들여다볼 묶음을 고릅니다." aria-label="Community to drill down"
            className="gs-select"
            value={effectiveCommunityId}
            onChange={(e) => onChangeCommunityId(e.target.value)}
          >
            {summary.communities.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label} ({c.nodeCount})
              </option>
            ))}
          </select>
        )}

        {mode === 'path' && (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 11, color: 'var(--gs-muted)' }}>Target:</span>
            <select
              data-tip="길을 찾을 도착 코드를 고릅니다." aria-label="Shortest path target symbol"
              className="gs-select"
              value={targetNodeId}
              onChange={(e) => setTargetNodeId(e.target.value)}
            >
              {pathCandidates.map((cand) => (
                <option key={cand.id} value={cand.id}>
                  {cand.label}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="gs-chip-scroll" role="group" aria-label="Relation filters">
          {availableRelations.map((rel) => (
            <button
              key={rel}
              type="button"
              className="gs-chip"
              data-tip={`${RELATION[rel] ?? rel}만 봅니다. 여러 개를 함께 고를 수 있습니다.`} aria-pressed={selectedRelations.includes(rel)}
              onClick={() => toggleRelation(rel)}
            >
              {rel}
            </button>
          ))}
          <button
            type="button"
            className="gs-chip"
            data-tip={includeInferred ? '이름으로 짐작한 연결도 보고 있습니다. 누르면 숨깁니다.' : '이름으로 짐작한 연결을 숨겼습니다. 누르면 다시 봅니다.'} aria-pressed={includeInferred}
            onClick={() => setIncludeInferred((v) => !v)}
          >
            INFERRED
          </button>
        </div>

        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginInlineStart: 'auto' }}>
          <ChatTransferMenu
            bridge={bridge}
            workspaceId={workspaceId}
            packetRequest={{
              workspaceId,
              kind: 'subgraph',
              subgraphMode: mode,
              nodeId: mode === 'community' ? undefined : effectiveFocusId || undefined,
              targetNodeId: mode === 'path' ? targetNodeId || undefined : undefined,
              communityId: mode === 'community' ? effectiveCommunityId || undefined : undefined,
              depth,
              language: language || undefined,
              folder: folder || undefined
            }}
            defaultTemplate={mode === 'blast' ? 'refactor' : mode === 'path' ? 'trace' : 'explain'}
            onToast={onToast}
          />
          <button
            type="button"
            className="gs-btn"
            data-tip="그림 전체가 보이게 크기를 맞춥니다."
            onClick={() => void rfInstanceRef.current?.fitView({ padding: 0.16, duration: 220 })}
          >
            <Maximize2 size={13} aria-hidden="true" />
            <span>Fit View</span>
          </button>
        </div>
      </div>

      <div className="gs-flow-viewport">
        {isLayouting && (
          <div className="gs-progress-pill" role="status" aria-live="polite">
            Laying out DAG...
          </div>
        )}

        <ReactFlow
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          onInit={(instance) => {
            rfInstanceRef.current = instance;
          }}
          onNodeClick={(_ev, node) => onSelectNode(node.id)}
          fitView
          minZoom={0.15}
          maxZoom={2}
          proOptions={{ hideAttribution: true }}
          ariaLabelConfig={{ 'controls.zoomIn.ariaLabel': '크게 봅니다.', 'controls.zoomOut.ariaLabel': '작게 봅니다.', 'controls.fitView.ariaLabel': '그림 전체가 보이게 크기를 맞춥니다.' }}
        >
          <Background gap={20} size={1} color="var(--gs-border)" />
          <Controls showInteractive={false} />
          <MiniMap
            pannable
            zoomable
            style={{ background: 'var(--gs-surface)', border: '1px solid var(--gs-border)' }}
            nodeColor={(n) => (n.data as FlowNodeCardData | undefined)?.communityColor ?? '#38bdf8'}
          />
        </ReactFlow>

        {subgraph && (
          <div className="gs-legend-bar">
            <span>
              {subgraph.nodes.length} nodes · {subgraph.edges.length} edges
              {subgraph.truncated ? ` (capped from ${subgraph.totalMatched})` : ''}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
