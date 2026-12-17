// Written for this plugin: runs the other graphify commands and shows what they print.
import { Fragment, useEffect, useRef, useState } from 'react';
import { ExternalLink, FolderOpen, Play, X } from 'lucide-react';
import { GROUPS, file, type Tool, type ToolField } from './toolCatalogue.js';
import { UpdateSection } from './UpdateSection.js';
import type { HostBridge, NodeDetail, SearchHit, ToolResult, ToolValue } from './../protocol';

const OTHER = '*';
// Work on one project's own folder; the others also read a merged graph.
const ONE_PROJECT = new Set(['extract', 'recluster', 'check-update', 'save-result', 'reflect', 'global-list', 'hook-status', 'provider-list', 'label']);

// `src/app.py:12`, `src/app.py:L12`, `src/app.py L12` and graphify's `[src=app.py loc=L12`.
const PLACE = /((?:[\w@.()[\]{}$+-]+\/)*[\w@.()[\]{}$+-]+\.[A-Za-z]\w{0,9})(?::L?| L| loc=L)(\d+)/g;

function Line({ text, onOpen }: { text: string; onOpen: (file: string, line: number) => void }) {
  const parts = [];
  let end = 0;
  for (const match of text.matchAll(PLACE)) {
    const skip = /^\[?src=/.exec(match[1])?.[0].length ?? 0;
    const start = match.index + skip;
    const path = match[1].slice(skip);
    parts.push(<Fragment key={end}>{text.slice(end, start)}</Fragment>);
    end = match.index + match[0].length;
    parts.push(
      <button key={`${start}b`} type="button" data-tip="편집기에서 이 줄을 엽니다." className="gs-tools-place" onClick={() => onOpen(path, Number(match[2]))}>
        {text.slice(start, end)}
      </button>
    );
  }
  return (
    <div className="gs-tools-line">
      {parts}
      {text.slice(end) || (end ? '' : ' ')}
    </div>
  );
}

/** A value that is not a symbol: words, a number, a choice, a switch or a secret. */
function PlainField({ field, value, onChange, onSubmit }: { field: ToolField; value: string; onChange: (text: string) => void; onSubmit: () => void }) {
  const { kind, label, hint, of, other } = field;
  const listed = of?.some(([known]) => known === value);
  if (kind === 'flag') {
    return (
      <label className="gs-tools-flag">
        <input type="checkbox" checked={value === '1'} onChange={(e) => onChange(e.target.checked ? '1' : '')} />
        <span>{label}</span>
      </label>
    );
  }
  return (
    <label className="gs-tools-field">
      <span className="gs-chat-label">{label}</span>
      {kind === 'choice' && of ? (
        <>
          <select className="gs-select" data-tip={`${label}을(를) 고릅니다.`} value={listed ? value : value ? OTHER : ''} onChange={(e) => onChange(e.target.value === OTHER ? ' ' : e.target.value)}>
            {!of.some(([known]) => known === '') && <option value="">고르세요</option>}
            {of.map(([known, name]) => (
              <option key={known} value={known}>
                {name}
              </option>
            ))}
            {other && <option value={OTHER}>{other}</option>}
          </select>
          {other && value && !listed && <input className="gs-select" aria-label={other} placeholder={other} value={value.trim()} onChange={(e) => onChange(e.target.value || ' ')} />}
        </>
      ) : kind === 'long' ? (
        <textarea className="gs-select" rows={3} value={value} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input
          className="gs-select"
          type={kind === 'secret' ? 'password' : 'text'}
          autoComplete="off"
          inputMode={kind === 'number' ? 'numeric' : undefined}
          value={value}
          placeholder={hint}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) onSubmit();
          }}
        />
      )}
    </label>
  );
}

interface FieldProps {
  label: string;
  wantsFile: boolean;
  value: ToolValue;
  onChange: (value: ToolValue) => void;
  onSearch: (query: string) => Promise<SearchHit[]>;
  onSubmit: () => void;
}

function Field({ label, wantsFile, value, onChange, onSearch, onSubmit }: FieldProps) {
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [focused, setFocused] = useState(false);
  const query = value.id ? '' : value.text.trim();

  useEffect(() => {
    if (!focused || query.length < 2) {
      setHits([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      onSearch(query)
        .then((found) => !cancelled && setHits(found.slice(0, 8)))
        .catch(() => !cancelled && setHits([]));
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [focused, query, onSearch]);

  return (
    <div className="gs-chat-field">
      <label className="gs-tools-field">
        <span className="gs-chat-label">{label}</span>
        <input
          className="gs-select"
          value={value.text}
          placeholder="이름을 입력하고 목록에서 고르세요"
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => onChange({ text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) onSubmit();
          }}
        />
      </label>
      {hits.length > 0 && (
        <div className="gs-tools-hits">
          {hits.map((hit) => (
            <button
              key={hit.id}
              type="button"
              className="gs-search-hit"
              data-tip={`이것으로 채웁니다.\n${hit.sourceFile ?? hit.label}`}
              // Before the field loses focus and the list goes away.
              onMouseDown={(e) => {
                e.preventDefault();
                onChange({ text: wantsFile ? (hit.sourceFile ?? hit.label) : hit.label, id: hit.id });
              }}
            >
              <span>{hit.label}</span>
              <span className="gs-search-hit-sub">
                {hit.sourceFile ?? hit.fileType}
                {hit.sourceLocation ? `:${hit.sourceLocation}` : ''}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

interface ToolsPanelProps {
  bridge: HostBridge;
  workspaceId: string;
  selected: NodeDetail | null;
  onSearch: (query: string) => Promise<SearchHit[]>;
  onOpenEditor: (sourceFile: string, line?: number) => void;
  onNamed: () => void;
  onToast: (message: string) => void;
  onClose: () => void;
}

export function ToolsPanel({ bridge, workspaceId, selected, onSearch, onOpenEditor, onNamed, onToast, onClose }: ToolsPanelProps) {
  const [tool, setTool] = useState<Tool>(GROUPS[0].tools[0]);
  const [values, setValues] = useState<Record<string, ToolValue>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ToolResult | null>(null);
  const [accounts, setAccounts] = useState<string[]>([]);
  const [account, setAccount] = useState('');
  const run = useRef(0);
  const shown = useRef<HTMLElement>(null);
  const naming = tool.id === 'label';
  const [agreed, setAgreed] = useState(false);
  const fields = [...(tool.fields ?? []), ...(tool.options ?? [])];
  // Reading documents with Claude Code uses one of the accounts on this computer.
  const asksAccount = naming || (tool.id === 'documents' && !values.backend?.text);
  const merged = workspaceId.startsWith('merged:') && (tool.asks !== undefined || ONE_PROJECT.has(tool.id));
  const wantsFile = tool.fields?.[0] === file;

  // Another project: what is on screen no longer belongs to it.
  useEffect(() => {
    run.current += 1;
    setBusy(false);
    setResult(null);
    setValues({});
  }, [workspaceId]);

  // The symbol picked on the map is what the person most likely means.
  useEffect(() => {
    if (!selected) return;
    const text = wantsFile ? selected.sourceFile : selected.label;
    if (text) setValues((prev) => ({ ...prev, node: { text, id: selected.id } }));
  }, [selected, wantsFile]);

  useEffect(() => {
    if (!asksAccount || accounts.length) return;
    bridge
      .request('tools.options', {})
      .then((options) => {
        setAccounts(options.accounts);
        setAccount(options.accounts[0] ?? '');
      })
      .catch(() => {});
  }, [bridge, asksAccount, accounts.length]);

  // In the narrow sidebar the answer lands below the fold.
  useEffect(() => {
    if (result) shown.current?.scrollIntoView({ block: 'start' });
  }, [result]);

  const choose = (next: Tool): void => {
    run.current += 1;
    setBusy(false);
    setResult(null);
    setAgreed(false);
    // Words typed for one tool mean nothing to the next, and a password must not stay behind.
    setValues((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => (key === 'node' || key === 'to') && (next.fields ?? []).some((field) => field.key === key && !field.kind))));
    setTool(next);
  };

  const ready = !merged && (tool.fields ?? []).every((field) => values[field.key]?.text.trim()) && (!asksAccount || account !== '') && (!tool.asks || agreed);

  const start = async (): Promise<void> => {
    if (!ready || busy) return;
    const own = ++run.current;
    setBusy(true);
    setResult(null);
    try {
      const request = {
        workspaceId,
        tool: tool.id,
        values: Object.fromEntries(fields.filter((field) => values[field.key]?.text.trim()).map((field) => [field.key, values[field.key]])),
        ...(asksAccount && { account }),
        ...((naming || (tool.asks && agreed)) && { confirmed: true })
      };
      let answer = await bridge.request('tools.run', request);
      while (answer.pending && own === run.current) answer = await bridge.request('tools.run', request);
      if (own !== run.current) return;
      setResult(answer);
      if (tool.fresh && answer.ok) onNamed();
    } catch (err) {
      if (own === run.current) setResult({ ok: false, output: err instanceof Error ? err.message : '실행하지 못했습니다' });
    } finally {
      if (own === run.current) {
        setBusy(false);
        setAgreed(false);
      }
    }
  };

  const input = (field: ToolField) =>
    field.kind ? (
      <PlainField key={`${tool.id}-${field.key}`} field={field} value={values[field.key]?.text ?? ''} onChange={(text) => setValues((prev) => ({ ...prev, [field.key]: { text } }))} onSubmit={() => void start()} />
    ) : (
      <Field
        key={`${tool.id}-${field.key}`}
        label={field.label}
        wantsFile={wantsFile}
        value={values[field.key] ?? { text: '' }}
        onChange={(value) => setValues((prev) => ({ ...prev, [field.key]: value }))}
        onSearch={onSearch}
        onSubmit={() => void start()}
      />
    );

  const open = (reveal: boolean): void => {
    bridge
      .request('tools.open', { workspaceId, tool: tool.id, reveal })
      .catch((err) => onToast(err instanceof Error ? err.message : '열지 못했습니다'));
  };

  const login = result && !result.ok ? /^LOGIN:(.+)$/.exec(result.output ?? '')?.[1] : undefined;

  return (
    <aside className="gs-tools" aria-label="도구">
      <div className="gs-drawer-header">
        <strong>도구</strong>
        <button type="button" className="gs-btn" onClick={onClose} data-tip="도구를 닫습니다." aria-label="도구 닫기">
          <X size={13} aria-hidden="true" />
        </button>
      </div>
      <div className="gs-drawer-body">
        {GROUPS.map((group) => (
          <div key={group.name} role="group" aria-label={group.name}>
            <div className="gs-chat-label">{group.name}</div>
            <div className="gs-tools-choices">
              {group.tools.map((item) => (
                <button key={item.id} type="button" className="gs-chip" data-tip={item.about} aria-pressed={item === tool} onClick={() => choose(item)}>
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        ))}

        <section className="gs-tools-form" aria-label={tool.label}>
          <strong>{tool.label}</strong>
          <p>{tool.about}</p>
          {tool.opens === 'page' && (
            <p>브라우저로 열면 화면을 그리는 스크립트를 외부 사이트에서 내려받습니다. 코드 내용은 보내지 않습니다.</p>
          )}
          {naming && (
            <p className="gs-tools-warning">
              묶음마다 <b>함수·클래스·파일 이름을 최대 12개씩</b> 아래 계정의 Claude(Haiku)로 보냅니다. 코드 본문은 보내지
              않습니다. 그 계정의 사용량을 씁니다.
            </p>
          )}
          {tool.asks && <p className="gs-tools-warning">{tool.asks}</p>}
          {tool.fields?.map(input)}
          {tool.options?.filter((field) => field.kind !== 'flag' && !(asksAccount && field.key === 'key')).map(input)}
          {tool.options?.filter((field) => field.kind === 'flag').map(input)}
          {asksAccount && (
            <label className="gs-tools-field">
              <span className="gs-chat-label">Claude 계정 폴더</span>
              <select className="gs-select" data-tip="이 일에 쓸 Claude 계정입니다. 그 계정의 사용량을 씁니다." value={account} onChange={(e) => setAccount(e.target.value)}>
                {accounts.map((name) => (
                  <option key={name} value={name}>
                    ~/{name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {tool.asks && !merged && (
            <label className="gs-tools-flag">
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
              <span>위 내용을 확인했습니다</span>
            </label>
          )}
          {merged && <p>프로젝트 하나만 연 상태에서 쓸 수 있습니다. 왼쪽 위에서 프로젝트를 하나 고르세요.</p>}
          <button type="button" className="gs-btn gs-btn--primary" data-tip={ready ? '위에 고른 작업을 실행합니다.' : '위 칸을 먼저 채우고 확인하세요.'} disabled={!ready || busy} onClick={() => void start()}>
            <Play size={12} aria-hidden="true" />
            <span>{busy ? '실행 중...' : naming ? '이름을 보내고 짓기' : tool.opens ? '만들기' : '실행'}</span>
          </button>
        </section>

        {result && (
          <section ref={shown} className="gs-tools-result" aria-label="결과" aria-live="polite">
            {result.file && (
              <div className="gs-tools-choices">
                {tool.opens === 'page' && (
                  <button type="button" className="gs-btn gs-btn--primary" data-tip="만든 문서를 기본 브라우저로 엽니다." onClick={() => open(false)}>
                    <ExternalLink size={13} aria-hidden="true" />
                    <span>브라우저로 열기</span>
                  </button>
                )}
                <button type="button" className="gs-btn" data-tip="만든 파일이 있는 폴더를 Finder로 엽니다." onClick={() => open(true)}>
                  <FolderOpen size={13} aria-hidden="true" />
                  <span>Finder에서 보기</span>
                </button>
              </div>
            )}
            {!result.ok && <div className="gs-tools-warning">{login ? '로그인이 필요합니다' : '실행하지 못했습니다'}</div>}
            <div className="gs-tools-output" data-flat={tool.id.startsWith('prs')}>
              {login
                ? `이 계정의 Claude 로그인이 만료됐습니다. 터미널에서 CLAUDE_CONFIG_DIR=~/${login} claude 를 실행해 다시 로그인하거나 다른 계정을 고르세요.`
                : result.output?.split('\n').map((text, i) => <Line key={i} text={text} onOpen={onOpenEditor} />)}
            </div>
            {result.truncated && <p>결과가 길어 앞부분만 보여줍니다.</p>}
          </section>
        )}
        <UpdateSection bridge={bridge} />
      </div>
    </aside>
  );
}
