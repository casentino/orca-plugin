// Written for this plugin: picks the domains, screens or pages to draw. The name picks one; the box adds another.
import { useEffect, useRef, useState } from 'react';
import type { FeatureList, FeatureUnit, LinkedUnit } from './../protocol';
import { ChevronDown } from 'lucide-react';
import { ALL_UNITS, unitToggle } from '../utils/units.js';

const NEARBY = 12;

interface UnitPickerProps {
  list: FeatureList;
  choices: FeatureUnit[];
  picked: string[];
  /** Every domain is drawn: nothing is ticked by itself. */
  all: boolean;
  /** Said instead of a domain, when something else is drawn. */
  other: string | null;
  onPick: (ids: string[]) => void;
  /** Finds what the picked ones are tied to in other projects; null when only one is open. */
  findLinked: ((ids: string[]) => Promise<LinkedUnit[]>) | null;
}

export function UnitPicker({ list, choices, picked, all, other, onPick, findLinked }: UnitPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [linked, setLinked] = useState<LinkedUnit[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !rootRef.current?.contains(e.target as globalThis.Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close, true);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  useEffect(() => {
    setLinked([]);
    if (!open || !findLinked || !picked.length || all) return;
    let stale = false;
    findLinked(picked)
      .then((found) => !stale && setLinked(found))
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [open, findLinked, picked, all]);
  const nearby = linked.filter((unit) => !picked.includes(unit.id) && choices.some((choice) => choice.id === unit.id));

  const names = picked.map((id) => choices.find((unit) => unit.id === id)?.name).filter(Boolean);
  const wanted = query.trim().toLowerCase();
  const row = (unit: FeatureUnit, where?: string) => {
    const on = !other && picked.includes(unit.id);
    const tip = all ? '전체에서 이것만 빼고 나머지를 그립니다.' : on ? (picked.length === 1 ? '그림에서 빼면 전체 도메인을 그립니다.' : '그림에서 뺍니다.') : '지금 그림에 더합니다.';
    return (
      <div key={unit.id} className={`gs-entry${on && !all ? ' gs-entry--on' : ''}`}>
        <input type="checkbox" checked={on} data-tip={tip} aria-label={`${unit.name} 같이 그리기`} onChange={() => onPick(other ? [unit.id] : unitToggle(all ? [ALL_UNITS] : picked, choices.map((choice) => choice.id), unit.id))} />
        <button
          type="button"
          data-tip={where ? '지금 고른 것에 더해 함께 그립니다.' : '이것만 그립니다.'}
          onClick={() => {
            onPick(where ? [...picked, unit.id] : [unit.id]);
            setOpen(false);
          }}
        >
          <span>
            {unit.name}
            {where && <small> {where}</small>}
          </span>
        </button>
      </div>
    );
  };
  return (
    <div className="gs-unit-picker" ref={rootRef}>
      <button type="button" className="gs-btn" aria-haspopup="dialog" aria-expanded={open} data-tip="그릴 도메인이나 지면을 고릅니다. 여러 개를 함께 고를 수 있습니다." onClick={() => setOpen((prev) => !prev)}>
        <span>{other ?? (all ? `전체 도메인 ${choices.length}개` : names.length > 2 ? `${names.slice(0, 2).join(', ')} 외 ${names.length - 2}개` : names.join(', ') || '도메인 고르기')}</span>
        <ChevronDown size={13} aria-hidden="true" />
      </button>
      {open && (
        <div className="gs-unit-menu" role="dialog" aria-label="도메인 고르기">
          <input type="search" autoFocus className="gs-entry-filter" placeholder="도메인·지면 찾기" aria-label="도메인·지면 찾기" value={query} onChange={(e) => setQuery(e.target.value)} />
          <p>이름을 누르면 그것만, 네모를 누르면 함께 그립니다. 모두 빼면 전체를 그립니다.</p>
          <div className="gs-unit-rows">
            {!wanted && (
              <div className={`gs-entry${all ? ' gs-entry--on' : ''}`}>
                <input type="checkbox" checked={all && !other} data-tip={all ? '전체를 그리고 있습니다. 아래에서 하나를 빼면 나머지를 그립니다.' : '모든 도메인을 함께 그립니다.'} aria-label="전체 도메인 그리기" onChange={() => !all && onPick([ALL_UNITS])} />
                <button type="button" data-tip="모든 도메인을 함께 그립니다." onClick={() => { onPick([ALL_UNITS]); setOpen(false); }}>
                  <span>전체 <small>{choices.length}개</small></span>
                </button>
              </div>
            )}
            {!wanted && nearby.length > 0 && (
              <section aria-label="API로 이어진 곳">
                <h4>고른 것과 API로 이어진 곳 {nearby.length}</h4>
                {nearby.slice(0, NEARBY).map((unit) => row(unit, unit.areaName))}
                {nearby.length > 1 && (
                  <button type="button" className="gs-mini-btn" data-tip="가장 많이 이어진 곳부터 최대 4곳을 지금 그림에 더합니다." onClick={() => onPick([...picked, ...nearby.slice(0, 4).map((unit) => unit.id)])}>
                    많이 이어진 {Math.min(4, nearby.length)}곳 함께 그리기
                  </button>
                )}
              </section>
            )}
            {list.areas.map((area) => {
              const inside = choices.filter((unit) => unit.area === area.id && (!wanted || `${area.name} ${unit.name}`.toLowerCase().includes(wanted)));
              return inside.length ? (
                <section key={area.id}>
                  <h4>{area.name}</h4>
                  {inside.map((unit) => row(unit))}
                </section>
              ) : null;
            })}
          </div>
        </div>
      )}
    </div>
  );
}
