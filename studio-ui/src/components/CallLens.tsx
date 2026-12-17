// Written for this plugin: one piece of code, what calls it and what it calls, as lists grouped by domain.
import { useEffect, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ChevronDown, ChevronRight, FileCode2, Info, LayoutGrid, ListTree } from 'lucide-react';
import type { AroundItem, AroundResult, CallMode, CallSymbol, GraphSummary, HostBridge, ImpactItem, SubgraphResult } from './../protocol';

interface CallLensProps {
  bridge: HostBridge;
  workspaceId: string;
  summary: GraphSummary;
  mode: CallMode;
  onChangeMode: (mode: CallMode) => void;
  nodeId: string | null;
  /** The other end, when an agent asked for the way between two. */
  targetId: string | null;
  onStart: (nodeId: string) => void;
  onSelectNode: (nodeId: string) => void;
  onOpenFlow: (nodeId: string) => void;
  onOpenUnit: (unitId: string) => void;
  onOpenEditor: (sourceFile: string, line?: number) => void;
}

const ROWS = 10;
// Up to this many rows everything is spelled out; beyond it only the first domain is, until another is opened.
const ALL_OPEN = 12;
const REASON: Record<string, string> = { queries: 'DB 조회·저장', enqueues: '나중에 실행', schedules: '예약 실행', triggers: '저장 뒤 실행', sends_signal: '신호', calls_api: 'HTTP 호출', depends_on: '먼저 실행', indirect_call: '넘겨서 실행' };

type Item = AroundItem | ImpactItem;
interface Group<T> {
  key: string;
  name: string;
  unitId: string | null;
  items: T[];
}

const nameOf = (symbol: CallSymbol) => {
  const label = symbol.label.replace(/^\./, '');
  return symbol.owner ? `${symbol.owner}.${label}` : label;
};
const shortFile = (file: string) => file.split('/').slice(-2).join('/');

/** By domain, screen or page; what belongs to none goes by its folder. */
function groupItems<T extends Item>(items: T[]): Group<T>[] {
  const groups = new Map<string, Group<T>>();
  for (const item of items) {
    const folder = item.file?.split('/').slice(0, -1).slice(0, 2).join('/');
    const key = item.place ? item.place.id : item.file ? `folder:${folder}` : 'library';
    const name = item.place?.name ?? (item.file ? folder || '맨 위 폴더' : '외부 라이브러리');
    const group = groups.get(key) ?? { key, name, unitId: item.place?.id ?? null, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => Number(!a.unitId) - Number(!b.unitId) || b.items.length - a.items.length);
}

interface GroupsProps<T extends Item> {
  items: T[];
  empty: string;
  onStart: (nodeId: string) => void;
  onOpenUnit: (unitId: string) => void;
  onOpenEditor: (sourceFile: string, line?: number) => void;
}

function Groups<T extends Item>({ items, empty, onStart, onOpenUnit, onOpenEditor }: GroupsProps<T>) {
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [all, setAll] = useState<Record<string, boolean>>({});
  if (!items.length) return <p className="gs-feature-note">{empty}</p>;
  const groups = groupItems(items);
  const few = items.length <= ALL_OPEN;

  const row = (item: T) => {
    const at = 'at' in item ? item.at : item.file ? { file: item.file, line: item.line } : null;
    const reason = 'relation' in item ? REASON[item.relation] : item.hop > 1 ? `${item.hop}단계` : '직접';
    const through = 'through' in item ? item.through : null;
    return (
      <div key={item.id} className="gs-feature-entry">
        <button type="button" className="gs-feature-row gs-calls-row" data-tip={`눌러서 이 코드를 가운데 두고 봅니다.\n${item.file ?? ''}${through ? `\n${through.replace(/^\./, '')} 부분과 이어집니다.` : ''}`} onClick={() => onStart(item.id)}>
          <span className="gs-feature-path">{nameOf(item)}</span>
          {reason && <span className="gs-feature-count">{reason}</span>}
          {item.inferred && <span className="gs-feature-count gs-flow-guess">추정</span>}
        </button>
        {at && (
          <button type="button" className="gs-mini-btn" data-tip={`편집기에서 ${'at' in item ? '부르는 줄을' : '코드를'} 엽니다.\n${at.file}${at.line ? `:${at.line}` : ''}`} aria-label={`${nameOf(item)} 코드 열기`} onClick={() => onOpenEditor(at.file, at.line ?? undefined)}>
            <FileCode2 size={12} aria-hidden="true" />
          </button>
        )}
      </div>
    );
  };
  return (
    <>
      {groups.map((group, i) => {
        const open = toggled[group.key] ?? (few || i === 0);
        const shown = all[group.key] ? group.items : group.items.slice(0, ROWS);
        return (
          <div key={group.key} className="gs-calls-group">
            <div className="gs-feature-entry">
              <button type="button" className="gs-feature-area" aria-expanded={open} data-tip={open ? '목록을 접습니다.' : '어떤 코드인지 펼쳐 봅니다.'} onClick={() => setToggled((prev) => ({ ...prev, [group.key]: !open }))}>
                {open ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
                <span className="gs-feature-path">{group.name}</span>
                <span className="gs-feature-count">{group.items.length}개</span>
              </button>
              {group.unitId && (
                <button type="button" className="gs-mini-btn" data-tip={`${group.name} 전체를 기능 탭에서 봅니다.`} aria-label={`${group.name} 기능 탭에서 보기`} onClick={() => onOpenUnit(group.unitId!)}>
                  <LayoutGrid size={12} aria-hidden="true" />
                </button>
              )}
            </div>
            {open && (
              <div className="gs-feature-units">
                {shown.map(row)}
                {shown.length < group.items.length && (
                  <button type="button" className="gs-mini-btn" data-tip="나머지도 보여줍니다." onClick={() => setAll((prev) => ({ ...prev, [group.key]: true }))}>
                    {group.items.length - shown.length}개 더 보기
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

export function CallLens({ bridge, workspaceId, summary, mode, onChangeMode, nodeId, targetId, onStart, onSelectNode, onOpenFlow, onOpenUnit, onOpenEditor }: CallLensProps) {
  const [found, setFound] = useState<AroundResult | null>(null);
  const [path, setPath] = useState<SubgraphResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [trail, setTrail] = useState<string[]>([]);

  useEffect(() => setTrail([]), [workspaceId]);
  useEffect(() => {
    setError(null);
    if (!nodeId) {
      setFound(null);
      return;
    }
    let stale = false;
    const fail = (err: unknown) => !stale && setError(err instanceof Error ? err.message : '호출을 읽지 못했습니다');
    bridge
      .request('graph.around', { workspaceId, nodeId })
      .then((next) => {
        if (stale) return;
        setFound(next);
        if (!next) setError('이 그래프에 없는 코드입니다. 검색해서 다시 골라 주세요.');
      })
      .catch(fail);
    setPath(null);
    if (mode === 'path' && targetId) bridge.request('graph.subgraph', { workspaceId, mode: 'path', nodeId, targetNodeId: targetId }).then((next) => !stale && setPath(next)).catch(fail);
    return () => {
      stale = true;
    };
  }, [bridge, workspaceId, summary, nodeId, mode, targetId]);

  const go = (id: string): void => {
    if (id === nodeId) return;
    if (nodeId) setTrail((prev) => [...prev.slice(-30), nodeId]);
    onStart(id);
    if (mode === 'path') onChangeMode('around');
  };
  const back = (): void => {
    const last = trail[trail.length - 1];
    setTrail((prev) => prev.slice(0, -1));
    onStart(last);
  };

  if (!nodeId) {
    // A file only gathers what is in it.
    const popular = summary.gods.filter((god) => !god.sourceFile?.endsWith(god.label));
    return (
      <div className="gs-feature-main">
        <div className="gs-feature-detail">
          <p className="gs-feature-note">위쪽 검색창에서 함수, 클래스, API 주소를 찾아 고르면 그것을 부르는 곳과 그것이 부르는 것을 봅니다.</p>
          {popular.length > 0 && (
            <section className="gs-panel-card">
              <h3 className="gs-panel-title">연결이 많은 코드부터 보기</h3>
              <div className="gs-feature-rows">
                {popular.slice(0, ROWS).map((god) => (
                  <button key={god.id} type="button" className="gs-feature-row" data-tip={`눌러서 호출을 봅니다.\n${god.sourceFile ?? ''}`} onClick={() => go(god.id)}>
                    <span className="gs-feature-path">{god.label.replace(/^\./, '')}</span>
                    {god.sourceFile && <span className="gs-feature-count">{shortFile(god.sourceFile)}</span>}
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    );
  }

  const tab = (id: CallMode, label: string, about: string) => (
    <button type="button" role="tab" className="gs-tab" aria-selected={mode === id} data-tip={about} onClick={() => onChangeMode(id)}>
      {label}
    </button>
  );
  const lists = { onStart: go, onOpenUnit, onOpenEditor };
  const node = found?.node;
  const units = (items: Item[]) => new Set(items.map((i) => i.place?.id).filter(Boolean)).size;
  return (
    <div className="gs-canvas-stage">
      <div className="gs-lens-toolbar">
        <div className="gs-nav-tabs" role="tablist" aria-label="호출 보기 방식">
          {tab('around', '앞뒤 호출', '바로 부르는 곳과 바로 부르는 것만 봅니다.')}
          {tab('impact', '영향 범위', '이 코드를 고치면 영향을 받을 수 있는 곳을 6단계까지 거슬러 봅니다.')}
          {targetId && tab('path', '둘 사이', '두 코드가 어떻게 이어지는지 봅니다.')}
        </div>
        {trail.length > 0 && (
          <button type="button" className="gs-btn" data-tip="바로 전에 보던 코드로 돌아갑니다." onClick={back}>
            <ArrowLeft size={13} aria-hidden="true" />
            <span>이전</span>
          </button>
        )}
      </div>
      <div className="gs-feature-main">
        {error && <p className="gs-feature-note">{error}</p>}
        {!found && !error && <p className="gs-feature-note">호출을 찾는 중입니다…</p>}
        {found && node && (
          <div className="gs-feature-detail" key={node.id}>
            <header>
              <p className="gs-feature-note">{[node.place?.name, node.file].filter(Boolean).join(' · ')}</p>
              <h2>{nameOf(node)}</h2>
              <div className="gs-tools-choices">
                {node.file && (
                  <button type="button" className="gs-mini-btn" data-tip="편집기에서 코드를 엽니다." onClick={() => onOpenEditor(node.file!, node.line ?? undefined)}>
                    <FileCode2 size={12} aria-hidden="true" /> 코드 열기
                  </button>
                )}
                <button type="button" className="gs-mini-btn" data-tip="이 코드가 실행하는 것을 순서대로 봅니다." onClick={() => onOpenFlow(node.id)}>
                  <ListTree size={12} aria-hidden="true" /> 흐름
                </button>
                <button type="button" className="gs-mini-btn" data-tip="import까지 포함한 모든 연결을 옆에 엽니다." onClick={() => onSelectNode(node.id)}>
                  <Info size={12} aria-hidden="true" /> 상세
                </button>
              </div>
            </header>

            {mode === 'around' && (
              <section className="gs-panel-card">
                <div className="gs-calls gs-calls--code">
                  <div className="gs-calls-side">
                    <h3 className="gs-panel-title">
                      들어오는 호출 <span className="gs-feature-count">{found.callers.total}개</span>
                    </h3>
                    <Groups items={found.callers.items} empty="부르는 곳을 찾지 못했습니다. 시작점이거나 설정으로 불리는 코드일 수 있습니다." {...lists} />
                  </div>
                  <div className="gs-calls-middle">
                    <ArrowRight size={14} aria-hidden="true" />
                    <strong>{nameOf(node)}</strong>
                    <ArrowRight size={14} aria-hidden="true" />
                  </div>
                  <div className="gs-calls-side">
                    <h3 className="gs-panel-title">
                      나가는 호출 <span className="gs-feature-count">{found.callees.total}개</span>
                    </h3>
                    <Groups items={found.callees.items} empty="다른 코드를 부르지 않습니다." {...lists} />
                  </div>
                </div>
                {Math.max(found.callers.total - found.callers.items.length, found.callees.total - found.callees.items.length) > 0 && <p className="gs-feature-note">너무 많아서 한쪽에 500개까지만 보입니다.</p>}
              </section>
            )}

            {mode === 'impact' && (
              <>
                <p className="gs-feature-note">
                  이 코드를 고치면 API 주소 {found.impact.addresses.length}개와 코드 {found.impact.items.length}개
                  {units(found.impact.items) > 0 && `(도메인·지면 ${units(found.impact.items)}곳)`}가 영향을 받을 수 있습니다.
                  {found.impact.cut && ' 더 먼 곳도 있지만 여기까지만 셉니다.'}
                </p>
                {found.impact.addresses.length > 0 && (
                  <section className="gs-panel-card">
                    <h3 className="gs-panel-title">API 주소</h3>
                    <Groups items={found.impact.addresses} empty="" {...lists} />
                  </section>
                )}
                <section className="gs-panel-card">
                  <h3 className="gs-panel-title">코드</h3>
                  <Groups items={found.impact.items} empty="이 코드를 부르는 곳을 찾지 못했습니다." {...lists} />
                </section>
              </>
            )}

            {mode === 'path' && path && (
              <section className="gs-panel-card">
                {path.edges.length === 0 && <p className="gs-feature-note">두 코드가 이어지지 않습니다.</p>}
                {[...path.nodes].sort((a, b) => a.hop - b.hop).map((step, i) => (
                  <div key={step.id}>
                    {i > 0 && path.edges.length > 0 && <ArrowDown size={12} aria-hidden="true" className="gs-calls-step" />}
                    <button type="button" className="gs-feature-row" data-tip={`눌러서 이 코드를 가운데 두고 봅니다.\n${step.sourceFile ?? ''}`} onClick={() => go(step.id)}>
                      <span className="gs-feature-path">{step.label.replace(/^\./, '')}</span>
                      {step.sourceFile && <span className="gs-feature-count">{shortFile(step.sourceFile)}</span>}
                    </button>
                  </div>
                ))}
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
