// Written for this plugin: every address, screen or page of the picked domains, beside the drawing. One or more can be drawn.
import { Fragment, useState } from 'react';
import type { FeatureEntry } from './../protocol';
import { entryOn, entryToggle } from '../utils/entries';

const PARTS: Array<[string | null, string]> = [
  ['public', '공개'],
  ['external', '외부'],
  ['internal', '내부'],
  [null, '']
];
const FILTER_FROM = 12;

export interface EntryGroup {
  id: string;
  name: string;
  entries: FeatureEntry[];
}
interface EntryListProps {
  groups: EntryGroup[];
  selected: string[];
  onSelect: (ids: string[]) => void;
}

export function EntryList({ groups, selected, onSelect }: EntryListProps) {
  const [query, setQuery] = useState('');
  const wanted = query.trim().toLowerCase();
  const all = groups.flatMap((group) => group.entries);
  const noun = all.some((entry) => entry.type === 'endpoint') ? 'API' : '화면';
  const ids = all.flatMap((entry) => (entry.id ? [entry.id] : []));
  const whole = selected.length === 0;
  const toggle = (id: string) => onSelect(entryToggle(selected, ids, id));

  const row = (entry: FeatureEntry) => {
    const [, method, path] = /^([A-Z]+) (.*)$/.exec(entry.label) ?? [null, null, entry.label];
    const on = entry.id !== null && entryOn(selected, entry.id);
    return (
      <div key={`${entry.id}|${entry.label}`} className={`gs-entry${on && !whole ? ' gs-entry--on' : ''}`}>
        <input type="checkbox" checked={on} disabled={!entry.id} data-tip={whole ? '전체 요약에서 이것만 빼고 나머지를 그립니다.' : on ? '그림에서 뺍니다.' : '지금 그림에 더합니다.'} aria-label={`${entry.label} 같이 그리기`} onChange={() => entry.id && toggle(entry.id)} />
        <button type="button" disabled={!entry.id} data-tip={`${entry.label}\n눌러서 이것이 거치는 코드만 그립니다.`} onClick={() => entry.id && onSelect([entry.id])}>
          {method && <b className={`gs-method gs-method--${method.toLowerCase()}`}>{method}</b>}
          <span>
            {path?.split('/').map((part, i) => (
              <Fragment key={i}>
                {i > 0 && '/'}
                <wbr />
                {part}
              </Fragment>
            ))}
          </span>
        </button>
      </div>
    );
  };
  return (
    <aside className="gs-entry-list" aria-label={`${noun} 목록`}>
      <button type="button" className="gs-entry-whole" aria-pressed={selected.length === 0} data-tip="가장 많이 얽힌 파일들만 한 장에 그립니다." onClick={() => onSelect([])}>
        전체 요약 그림
      </button>
      <h3>
        {noun} {all.length}개{selected.length > 1 && ` · ${selected.length}개 고름`}
      </h3>
      {all.length > FILTER_FROM && <input type="search" className="gs-entry-filter" placeholder="목록에서 찾기" aria-label="목록에서 찾기" value={query} onChange={(e) => setQuery(e.target.value)} />}
      {groups.map((group) => {
        const shown = wanted ? group.entries.filter((entry) => entry.label.toLowerCase().includes(wanted)) : group.entries;
        if (!shown.length) return null;
        return (
          <section key={group.id}>
            {groups.length > 1 && (
              <h3>
                {group.name} {shown.length}
              </h3>
            )}
            {PARTS.map(([part, name]) => {
              const inside = shown.filter((entry) => (entry.part ?? null) === part);
              return inside.length ? (
                <Fragment key={name || 'all'}>
                  {name && (
                    <h4>
                      {name} {inside.length}
                    </h4>
                  )}
                  {inside.map(row)}
                </Fragment>
              ) : null;
            })}
          </section>
        );
      })}
    </aside>
  );
}
