// Written for this plugin: the project as the units people work on — domains, screens and pages.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AppWindow,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Component as ComponentIcon,
  FileCode2,
  Server,
  Smartphone,
  ListTree
} from 'lucide-react';
import { UnitCalls } from './UnitCalls.js';
import type {
  FeatureArea,
  FeatureCalls,
  FeatureDetail,
  FeatureEntry,
  FeatureFile,
  FeatureLinks,
  FeatureList,
  FeatureUnit,
  HostBridge
} from './../protocol';

interface FeatureLensProps {
  bridge: HostBridge;
  workspaceId: string;
  /** Changes when the graph was rebuilt. */
  revision: unknown;
  isCompact: boolean;
  /** Without one, a row opens its file instead of its node. */
  hasGraph: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onSelectNode: (nodeId: string) => void;
  onOpenFlow: (nodeId: string) => void;
  onOpenEditor: (sourceFile: string, line?: number) => void;
}

const AREA: Record<string, { label: string; unit: string }> = {
  django: { label: 'Django', unit: '도메인' },
  fastapi: { label: 'FastAPI', unit: '도메인' },
  ios: { label: 'iOS', unit: '지면' },
  android: { label: 'Android', unit: '지면' },
  rn: { label: 'React Native', unit: '지면' },
  web: { label: '웹', unit: '페이지' },
  library: { label: '공용', unit: '묶음' },
  other: { label: '기타', unit: '묶음' }
};
const ENTRY: Record<string, string> = { endpoint: 'API 주소', screen: '화면', page: '페이지' };
const PART: Record<string, string> = { public: '공개', internal: '내부', external: '외부' };
const FIRST = 12;
const AREA_ID = 'area:';

interface Section {
  area: FeatureArea;
  total: number;
  groups: [string, FeatureUnit[]][];
  shared: FeatureUnit[];
}
interface Bar {
  id: string;
  name: string;
  note: string;
  size: number;
}
const unitsOf = (section: Section) => section.groups.flatMap(([, units]) => units);

function AreaIcon({ kind }: { kind: string }) {
  const Icon =
    kind === 'django' || kind === 'fastapi'
      ? Server
      : kind === 'ios' || kind === 'android' || kind === 'rn'
        ? Smartphone
        : kind === 'web'
          ? AppWindow
          : ComponentIcon;
  return <Icon size={13} aria-hidden="true" />;
}

/** A long list shows its start; the rest comes when asked for. */
function Rows<T>({ items, total, children }: { items: T[]; total?: number; children: (item: T) => React.ReactNode }) {
  const [all, setAll] = useState(false);
  const count = total ?? items.length;
  return (
    <div className="gs-feature-rows">
      {(all ? items : items.slice(0, FIRST)).map(children)}
      {!all && items.length > FIRST && (
        <button type="button" className="gs-mini-btn" data-tip="나머지도 보여줍니다." onClick={() => setAll(true)}>
          {count - FIRST}개 더 보기
        </button>
      )}
      {all && count > items.length && <p className="gs-feature-note">많은 순으로 {items.length}개까지만 보입니다.</p>}
    </div>
  );
}

function Files({ files, total, onOpen }: { files: FeatureFile[]; total: number; onOpen: (path: string) => void }) {
  return (
    <Rows items={files} total={total}>
      {(file) => (
        <button key={file.path} type="button" className="gs-feature-row" data-tip={`편집기에서 엽니다.\n${file.path}${file.users !== undefined ? `\n${file.users}곳이 같이 씁니다.` : ''}`} onClick={() => onOpen(file.path)}>
          <span className="gs-feature-path">{file.path}</span>
          {file.users !== undefined && <span className="gs-feature-count">{file.users}곳</span>}
        </button>
      )}
    </Rows>
  );
}

function Links({ title, empty, links, onPick }: { title: string; empty: string; links: FeatureLinks; onPick: (id: string) => void }) {
  const row = (unit: FeatureLinks['units'][number]) => (
    <button key={unit.id} type="button" className="gs-feature-row" data-tip={`${unit.name}(으)로 옮겨 가서 봅니다.\n이어진 곳 ${unit.count.toLocaleString()}군데`} onClick={() => onPick(unit.id)}>
      <span className="gs-feature-path">{unit.name}</span>
      <span className="gs-feature-count">{unit.count.toLocaleString()}</span>
    </button>
  );
  return (
    <section className="gs-panel-card">
      <h3 className="gs-panel-title">{title}</h3>
      {links.units.length === 0 && links.shared.length === 0 && <p className="gs-feature-note">{empty}</p>}
      {links.units.length > 0 && <Rows items={links.units}>{row}</Rows>}
      {links.shared.length > 0 && (
        <>
          <p className="gs-feature-note">공용 코드</p>
          <Rows items={links.shared}>{row}</Rows>
        </>
      )}
    </section>
  );
}

/** A list that is there when asked for, so the calls stay the first thing seen. */
function Fold({ title, open: first = false, children }: { title: string; open?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(first);
  return (
    <section className="gs-panel-card">
      <button type="button" data-tip={open ? '접습니다.' : '펼쳐서 봅니다.'} className="gs-feature-area gs-feature-fold" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
        {title}
      </button>
      {open && children}
    </section>
  );
}

function Detail({
  detail,
  calls,
  hasGraph,
  onPick,
  onSelectNode,
  onOpenFlow,
  onOpenEditor
}: { detail: FeatureDetail; calls: FeatureCalls | null; onPick: (id: string) => void } & Pick<FeatureLensProps, 'hasGraph' | 'onSelectNode' | 'onOpenFlow' | 'onOpenEditor'>) {
  const [part, setPart] = useState<string | null>(null);
  const parts = [...new Set(detail.entries.map((e) => e.part).filter((p): p is string => Boolean(p)))];
  const entries = part ? detail.entries.filter((e) => e.part === part) : detail.entries;
  const open = (path: string) => onOpenEditor(path);
  const kind = AREA[detail.areaKind] ?? AREA.other;
  const pair = (
    <div className="gs-feature-pair">
      <Links title="여기를 쓰는 곳" empty="이 레포 안에는 없습니다." links={detail.usedBy} onPick={onPick} />
      <Links title="여기서 쓰는 것" empty="다른 묶음을 쓰지 않습니다." links={detail.uses} onPick={onPick} />
    </div>
  );

  return (
    <div className="gs-feature-detail">
      <header>
        <p className="gs-feature-note">
          {[detail.areaName, detail.group].filter(Boolean).join(' / ')} · {detail.kind === 'shared' ? '공용 코드' : kind.unit}
        </p>
        <h2>{detail.name}</h2>
        <p className="gs-feature-note">
          코드 {detail.ownCount}개
          {detail.commonCount > 0 && ` · 같이 쓰는 코드 ${detail.commonCount}개`}
          {detail.testCount > 0 && ` · 테스트 ${detail.testCount}개`}
        </p>
      </header>

      {calls && <UnitCalls name={detail.name} unit={kind.unit} calls={calls} onPick={onPick} onSelectNode={onSelectNode} onOpenFlow={onOpenFlow} onOpenEditor={onOpenEditor} />}
      {calls ? <Fold title="import까지 모두 보기">{pair}</Fold> : pair}

      {detail.entries.length > 0 && (
        <Fold title={`${ENTRY[detail.entries[0].type]} (${detail.entries.length})`} open={detail.entries.length === 1}>
          {parts.length > 1 && (
            <div className="gs-tools-choices" role="group" aria-label="쓰는 곳으로 거르기">
              {[null, ...parts].map((p) => (
                <button key={p ?? 'all'} type="button" className="gs-chip" data-tip={p ? `${PART[p]}용 API 주소만 봅니다.` : '모든 API 주소를 봅니다.'} aria-pressed={part === p} onClick={() => setPart(p)}>
                  {p ? PART[p] : '전체'}
                </button>
              ))}
            </div>
          )}
          <Rows key={part ?? 'all'} items={entries}>
            {(entry: FeatureEntry) => (
              <div key={entry.id ?? entry.label} className="gs-feature-entry">
                <button
                  type="button"
                  className="gs-feature-row"
                  data-tip={[entry.id && hasGraph ? '눌러서 상세 정보를 봅니다.' : '편집기에서 엽니다.', entry.file, ...entry.also].filter(Boolean).join('\n')}
                  onClick={() => (entry.id && hasGraph ? onSelectNode(entry.id) : entry.file && onOpenEditor(entry.file, entry.line ?? undefined))}
                >
                  <span className="gs-feature-path">{entry.label}</span>
                  {entry.opens && detail.areaKind !== 'rn' && <span className="gs-feature-count">RN {entry.opens}</span>}
                  {entry.part && entry.part !== 'public' && <span className="gs-feature-count">{PART[entry.part]}</span>}
                </button>
                {entry.id && hasGraph && (
                  <button type="button" className="gs-mini-btn" data-tip="여기서 실행되는 것을 순서대로 봅니다." aria-label={`${entry.label} 흐름 보기`} onClick={() => onOpenFlow(entry.id!)}>
                    <ListTree size={12} aria-hidden="true" />
                  </button>
                )}
                {entry.file && (
                  <button type="button" className="gs-mini-btn" data-tip="편집기에서 코드를 엽니다." aria-label={`${entry.label} 코드 열기`} onClick={() => onOpenEditor(entry.file!, entry.line ?? undefined)}>
                    <FileCode2 size={12} aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
          </Rows>
        </Fold>
      )}

      <Fold title={`${detail.kind === 'shared' ? '코드' : '여기에만 있는 코드'} (${detail.ownCount})`}>
        <Files files={detail.own} total={detail.ownCount} onOpen={open} />
      </Fold>
      {detail.commonCount > 0 && (
        <Fold title={`같이 쓰는 코드 (${detail.commonCount})`}>
          <p className="gs-feature-note">오른쪽은 쓰는 {kind.unit} 수입니다. 고치면 그만큼 영향이 갑니다.</p>
          <Files files={detail.common} total={detail.commonCount} onOpen={open} />
        </Fold>
      )}
      {detail.testCount > 0 && (
        <Fold title={`테스트 (${detail.testCount})`}>
          <Files files={detail.tests} total={detail.testCount} onOpen={open} />
        </Fold>
      )}
    </div>
  );
}

export function FeatureLens(props: FeatureLensProps) {
  const { bridge, workspaceId, revision, isCompact, hasGraph, selectedId, onSelect } = props;
  const [list, setList] = useState<FeatureList | null>(null);
  const [detail, setDetail] = useState<{ unit: FeatureDetail | null; calls: FeatureCalls | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const detailRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let stale = false;
    setError(null);
    bridge
      .request('features.list', { workspaceId })
      .then((next) => !stale && setList(next))
      .catch((err) => !stale && setError(err instanceof Error ? err.message : '기능을 읽지 못했습니다'));
    return () => {
      stale = true;
    };
  }, [bridge, workspaceId, revision]);

  useEffect(() => {
    if (!selectedId || selectedId.startsWith(AREA_ID) || !list) {
      setDetail(null);
      return;
    }
    let stale = false;
    // Calls need the whole graph, which can be too large to open; the rest does not.
    const calls = hasGraph ? bridge.request('features.calls', { workspaceId, id: selectedId }).catch(() => null) : null;
    Promise.all([bridge.request('features.unit', { workspaceId, id: selectedId }), calls])
      .then(([unit, found]) => {
        if (stale) return;
        setDetail({ unit, calls: found });
        detailRef.current?.scrollTo({ top: 0 });
      })
      .catch((err) => !stale && setError(err instanceof Error ? err.message : '기능을 읽지 못했습니다'));
    return () => {
      stale = true;
    };
  }, [bridge, workspaceId, selectedId, list, hasGraph]);

  const words = query.trim().toLowerCase();
  const sections = useMemo((): Section[] => {
    const byArea = new Map<string, FeatureUnit[]>();
    for (const unit of list?.units ?? []) byArea.set(unit.area, [...(byArea.get(unit.area) ?? []), unit]);
    return (list?.areas ?? []).map((area) => {
      const units = (byArea.get(area.id) ?? []).filter((u) => !words || `${area.name} ${u.group} ${u.name}`.toLowerCase().includes(words));
      const main = units.filter((u) => u.kind !== 'shared');
      const groups = new Map<string, FeatureUnit[]>();
      for (const unit of main) groups.set(unit.group, [...(groups.get(unit.group) ?? []), unit]);
      return { area, total: main.length, groups: [...groups].sort((a, b) => a[0].localeCompare(b[0])), shared: units.filter((u) => u.kind === 'shared') };
    });
  }, [list, words]);

  if (error && !list) return <p className="gs-feature-empty">{error}</p>;
  if (!list) return <p className="gs-feature-empty">도메인, 지면, 페이지로 나누는 중입니다…</p>;

  const projects = [...new Set(list.areas.map((a) => a.project))];
  const several = list.areas.filter((a) => a.kind !== 'library' && a.kind !== 'other').length > 2;
  const picked = selectedId?.startsWith(AREA_ID) ? sections.find((s) => AREA_ID + s.area.id === selectedId) : undefined;
  const isOpen = (key: string, fallback: boolean) => (words ? true : toggled[key] ?? fallback);
  const toggle = (key: string, fallback: boolean) => setToggled((prev) => ({ ...prev, [key]: !(prev[key] ?? fallback) }));
  const item = (unit: FeatureUnit) => (
    <button key={unit.id} type="button" className="gs-feature-item" aria-current={unit.id === selectedId} data-tip={`${unit.name}의 호출 관계와 코드를 봅니다.`} onClick={() => onSelect(unit.id)}>
      <span className="gs-feature-path">{unit.name}</span>
      <span className="gs-feature-count">{unit.kind === 'domain' ? `코드 ${unit.files}` : ''}</span>
    </button>
  );
  const fold = (key: string, fallback: boolean, className: string, content: React.ReactNode) => (
    <button type="button" className={className} data-tip={isOpen(key, fallback) ? '목록을 접습니다.' : '목록을 펼칩니다.'} aria-expanded={isOpen(key, fallback)} onClick={() => toggle(key, fallback)}>
      {isOpen(key, fallback) ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
      {content}
    </button>
  );
  const heading = (area: FeatureArea, total: number, shared: number) => {
    const kind = AREA[area.kind] ?? AREA.other;
    return (
      <>
        <AreaIcon kind={area.kind} />
        <span className="gs-feature-path">{area.name}</span>
        <span className="gs-feature-count">{total ? `${kind.unit} ${total}` : `${shared}`}</span>
      </>
    );
  };

  const areaRows = ({ area, total, groups, shared }: Section) => {
    const open = !several && area.kind !== 'library';
    return (
      <section key={area.id}>
        {fold(area.id, open, 'gs-feature-area', heading(area, total, shared.length))}
        {isOpen(area.id, open) && (
          <div className="gs-feature-units">
            {groups.map(([group, units]) =>
              group ? (
                <div key={group}>
                  {fold(`${area.id}:${group}`, total <= 40, 'gs-feature-group', <span className="gs-feature-path">{group} ({units.length})</span>)}
                  {isOpen(`${area.id}:${group}`, total <= 40) && <div className="gs-feature-units">{units.map(item)}</div>}
                </div>
              ) : (
                units.map(item)
              )
            )}
            {shared.length > 0 &&
              (total ? (
                <div>
                  {fold(`${area.id}:shared`, false, 'gs-feature-group', <span>공용 코드 ({shared.length})</span>)}
                  {isOpen(`${area.id}:shared`, false) && <div className="gs-feature-units">{shared.map(item)}</div>}
                </div>
              ) : (
                shared.map(item)
              ))}
          </div>
        )}
      </section>
    );
  };

  const showList = !isCompact || !selectedId;
  return (
    <div className="gs-feature">
      {showList && (
        <nav className="gs-feature-list" aria-label="기능 목록">
          <input type="search" className="gs-select" value={query} placeholder="도메인, 지면, 페이지 찾기" aria-label="기능 찾기" onChange={(e) => setQuery(e.target.value)} />
          {list.missing.length > 0 && <p className="gs-feature-note">아직 그래프가 없는 프로젝트: {list.missing.join(', ')}</p>}
          {projects.map((project) => {
            const mine = sections.filter((s) => s.area.project === project && (!words || s.total || s.shared.length));
            if (!mine.length) return null;
            if (projects.length < 2) return mine.map(areaRows);
            return (
              <section key={project}>
                {fold(project, false, 'gs-feature-area', <span className="gs-feature-path">{project}</span>)}
                {isOpen(project, false) && <div className="gs-feature-units">{mine.map(areaRows)}</div>}
              </section>
            );
          })}
          {words && sections.every((s) => !s.total && !s.shared.length) && <p className="gs-feature-note">찾는 이름이 없습니다.</p>}
        </nav>
      )}
      {(!isCompact || selectedId) && (
        <div className="gs-feature-main" ref={detailRef}>
          {isCompact && (
            <button type="button" className="gs-btn" data-tip="도메인, 지면, 페이지 목록으로 돌아갑니다." onClick={() => onSelect(null)}>
              <ArrowLeft size={13} aria-hidden="true" />
              <span>목록</span>
            </button>
          )}
          {error && <p className="gs-feature-note">{error}</p>}
          {detail?.unit && detail.unit.id === selectedId ? (
            <Detail key={detail.unit.id} detail={detail.unit} calls={detail.calls} hasGraph={hasGraph} onPick={onSelect} onSelectNode={props.onSelectNode} onOpenFlow={props.onOpenFlow} onOpenEditor={props.onOpenEditor} />
          ) : (
            (picked || !selectedId) && <Overview projects={projects} sections={sections} picked={picked} onPick={onSelect} />
          )}
        </div>
      )}
    </div>
  );
}

/** Before a unit is picked: the biggest of each project, or everything in the workspace that was picked. */
function Overview({ projects, sections, picked, onPick }: { projects: string[]; sections: Section[]; picked?: Section; onPick: (id: string) => void }) {
  const unit = (u: FeatureUnit): Bar => ({ id: u.id, name: u.name, note: `코드 ${u.files}`, size: u.files });
  const card = (key: string, title: React.ReactNode, note: string, bars: Bar[], most: number) => {
    const top = [...bars].sort((a, b) => b.size - a.size).slice(0, most);
    return (
      <section key={key} className="gs-panel-card">
        <h3 className="gs-panel-title">
          <span className="gs-feature-title">{title}</span>
          <span className="gs-feature-count">{note}</span>
        </h3>
        <div className="gs-feature-rows">
          {top.map((bar) => (
            <button key={bar.id} type="button" className="gs-feature-row gs-feature-bar" data-tip={`${bar.name} 보기\n막대는 이 목록에서 가장 큰 것과 비교한 크기입니다.`} onClick={() => onPick(bar.id)}>
              <span className="gs-feature-path">{bar.name}</span>
              <span className="gs-feature-count">{bar.note}</span>
              <span className="gs-feature-fill" style={{ inlineSize: `${(bar.size / top[0].size) * 100}%` }} />
            </button>
          ))}
        </div>
      </section>
    );
  };
  const areaCard = (section: Section, most: number) => {
    const { area } = section;
    const kind = AREA[area.kind] ?? AREA.other;
    const units = unitsOf(section);
    return card(area.id, <><AreaIcon kind={area.kind} />{area.name}</>, `${kind.label} · ${kind.unit} ${units.length}`, units.map(unit), most);
  };

  if (picked) return <div className="gs-feature-detail">{areaCard(picked, Infinity)}</div>;
  return (
    <div className="gs-feature-cards">
      {projects.flatMap((project) => {
        const mine = sections.filter((s) => s.area.project === project && s.total > 0);
        // A monorepo is shown by workspace; its pages come after one is picked.
        if (mine.length <= 4) return mine.map((s) => areaCard(s, 10));
        const bars = mine.map((s) => ({ id: AREA_ID + s.area.id, name: s.area.name, note: `${AREA[s.area.kind]?.unit ?? '묶음'} ${s.total}`, size: s.total }));
        return [card(project, <><AreaIcon kind="web" />{project}</>, `워크스페이스 ${mine.length}`, bars, Infinity)];
      })}
    </div>
  );
}
