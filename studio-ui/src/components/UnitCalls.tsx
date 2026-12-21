// Written for this plugin: one domain, screen or page in the middle, what calls it and what it calls on either side.
import { useState } from 'react';
import { ArrowRight, FileCode2, ListTree, LocateFixed } from 'lucide-react';
import type { CallPair, CallSymbol, FeatureCalls } from './../protocol';

interface UnitCallsProps {
  name: string;
  /** What one unit is called here: 도메인, 지면 or 페이지. */
  unit: string;
  calls: FeatureCalls;
  onPick: (id: string) => void;
  onSelectNode: (nodeId: string) => void;
  onOpenFlow: (nodeId: string) => void;
  onOpenEditor: (sourceFile: string, line?: number) => void;
}

type Side = 'usedBy' | 'uses';
const FIRST = 10;
const FIRST_TARGETS = 8;
const FIRST_CALLERS = 4;
const REASON: Record<string, string> = { queries: 'DB 조회·저장', stored_in: '저장 테이블', enqueues: '나중에 실행', schedules: '예약 실행', triggers: '저장 뒤 실행', sends_signal: '신호', calls_api: 'HTTP 호출' };

const nameOf = (symbol: CallSymbol) => {
  const label = symbol.label.replace(/^\./, '');
  return symbol.owner ? `${symbol.owner}.${label}` : label;
};
const shortFile = (file: string) => file.split('/').slice(-2).join('/');

export function UnitCalls({ name, unit, calls, onPick, onSelectNode, onOpenFlow, onOpenEditor }: UnitCallsProps) {
  const [picked, setPicked] = useState<{ side: Side; id: string } | null>(null);
  const [all, setAll] = useState<Record<string, boolean>>({});
  const more = (key: string, count: number) => (
    <button type="button" className="gs-mini-btn" data-tip="나머지도 보여줍니다." onClick={() => setAll((prev) => ({ ...prev, [key]: true }))}>
      {count}개 더 보기
    </button>
  );

  const row = (side: Side, pair: CallPair) => (
    <div key={pair.id} className="gs-calls-unit" data-picked={picked?.side === side && picked.id === pair.id}>
      <button
        type="button"
        className="gs-feature-row"
        aria-expanded={picked?.side === side && picked.id === pair.id}
        data-tip={`${side === 'uses' ? `${name} → ${pair.name}` : `${pair.name} → ${name}`}\n눌러서 어떤 함수를 부르는지 봅니다.`}
        onClick={() => setPicked((prev) => (prev?.side === side && prev.id === pair.id ? null : { side, id: pair.id }))}
      >
        <span className="gs-feature-path">{pair.name}</span>
        <span className="gs-feature-count">{pair.count.toLocaleString()}번</span>
      </button>
      <button type="button" className="gs-mini-btn" data-tip={`${pair.name}을(를) 가운데 두고 봅니다.`} aria-label={`${pair.name} 가운데로`} onClick={() => onPick(pair.id)}>
        <LocateFixed size={12} aria-hidden="true" />
      </button>
    </div>
  );
  const column = (side: Side, title: string, empty: string) => {
    const { units, shared } = calls[side];
    const shown = all[side] ? units : units.slice(0, FIRST);
    // Shared code stays folded, unless it is all there is.
    const open = all[`${side}:shared`] ?? (units.length === 0 && shared.length <= FIRST);
    return (
      <div className="gs-calls-side">
        <h3 className="gs-panel-title">
          {title} {units.length > 0 && <span className="gs-feature-count">{units.length}곳</span>}
        </h3>
        {units.length === 0 && <p className="gs-feature-note">{empty}</p>}
        {shown.map((pair) => row(side, pair))}
        {shown.length < units.length && more(side, units.length - shown.length)}
        {shared.length > 0 && (
          <button type="button" className="gs-mini-btn" data-tip="여러 곳이 같이 쓰는 코드와의 호출입니다. 눌러서 펼치거나 접습니다." aria-expanded={open} onClick={() => setAll((prev) => ({ ...prev, [`${side}:shared`]: !open }))}>
            공용 코드 {shared.length}곳 {open ? '접기' : '보기'}
          </button>
        )}
        {open && shared.map((pair) => row(side, pair))}
      </div>
    );
  };

  const pair = picked && [...calls[picked.side].units, ...calls[picked.side].shared].find((p) => p.id === picked.id);
  const from = picked?.side === 'uses' ? name : pair?.name;
  const to = picked?.side === 'uses' ? pair?.name : name;
  return (
    <section className="gs-panel-card" aria-label="호출 관계">
      <div className="gs-calls">
        {column('usedBy', '들어오는 호출', `여기를 직접 부르는 ${unit}이 없습니다.`.replace('페이지이', '페이지가'))}
        <div className="gs-calls-middle">
          <ArrowRight size={14} aria-hidden="true" />
          <strong>{name}</strong>
          <ArrowRight size={14} aria-hidden="true" />
        </div>
        {column('uses', '나가는 호출', `다른 ${unit}을 직접 부르지 않습니다.`.replace('페이지을', '페이지를'))}
      </div>
      {!pair && calls.uses.units.length + calls.usedBy.units.length > 0 && <p className="gs-feature-note">이름을 누르면 어떤 함수를 부르는지 나옵니다.</p>}
      {pair && (
        <div className="gs-calls-detail" key={`${picked!.side}${pair.id}`}>
          <h3 className="gs-panel-title">
            <span className="gs-feature-title">
              {from} <ArrowRight size={12} aria-hidden="true" /> {to}
            </span>
            <span className="gs-feature-count">
              함수 {pair.targetCount}개 · {pair.count}번{pair.guessed > 0 && ` (추정 ${pair.guessed})`}
            </span>
          </h3>
          {(all[`${pair.id}:${picked!.side}`] ? pair.targets : pair.targets.slice(0, FIRST_TARGETS)).map((target) => {
            const key = `${picked!.side}:${target.id}:${pair.id}`;
            const callers = all[key] ? target.callers : target.callers.slice(0, FIRST_CALLERS);
            return (
              <div key={target.id} className="gs-calls-target">
                <div className="gs-feature-entry">
                  <button type="button" className="gs-feature-row" data-tip={`눌러서 상세 정보를 봅니다.\n${target.file ?? ''}`} onClick={() => onSelectNode(target.id)}>
                    <strong className="gs-feature-path">{nameOf(target)}</strong>
                    <span className="gs-feature-count">{target.count}번</span>
                  </button>
                  <button type="button" className="gs-mini-btn" data-tip="이 함수가 실행하는 것을 순서대로 봅니다." aria-label={`${nameOf(target)} 흐름 보기`} onClick={() => onOpenFlow(target.id)}>
                    <ListTree size={12} aria-hidden="true" />
                  </button>
                </div>
                {callers.map((caller, i) => (
                  <button key={i} type="button" className="gs-feature-row gs-calls-caller" data-tip={`편집기에서 부르는 줄을 엽니다.\n${caller.at.file}${caller.at.line ? `:${caller.at.line}` : ''}`} onClick={() => onOpenEditor(caller.at.file, caller.at.line ?? undefined)}>
                    <span className="gs-feature-path">{nameOf(caller)}</span>
                    {REASON[caller.relation] && <span className="gs-feature-count">{REASON[caller.relation]}</span>}
                    {caller.inferred && <span className="gs-feature-count gs-flow-guess">추정</span>}
                    <span className="gs-feature-count gs-calls-file">
                      <FileCode2 size={11} aria-hidden="true" /> {shortFile(caller.at.file)}
                      {caller.at.line ? `:${caller.at.line}` : ''}
                    </span>
                  </button>
                ))}
                {callers.length < target.callers.length && more(key, target.callers.length - callers.length)}
                {callers.length === target.callers.length && target.count > callers.length && <p className="gs-feature-note">{target.count - callers.length}번 더 부릅니다.</p>}
              </div>
            );
          })}
          {!all[`${pair.id}:${picked!.side}`] && pair.targets.length > FIRST_TARGETS && more(`${pair.id}:${picked!.side}`, pair.targets.length - FIRST_TARGETS)}
          {pair.targetCount > pair.targets.length && (all[`${pair.id}:${picked!.side}`]) && <p className="gs-feature-note">많이 부르는 순으로 {pair.targets.length}개까지만 보입니다.</p>}
        </div>
      )}
    </section>
  );
}
