// Written for this plugin: runs the other graphify commands and shows what they print.
import { Fragment, useEffect, useRef, useState } from 'react';
import { ExternalLink, FolderOpen, Play, X } from 'lucide-react';
import { UpdateSection } from './UpdateSection.js';
import type { HostBridge, NodeDetail, SearchHit, ToolResult, ToolValue } from './../protocol';

interface Tool {
  id: string;
  label: string;
  about: string;
  fields?: Array<{ key: string; label: string; plain?: boolean }>;
  opens?: 'page' | 'folder' | 'file';
}

const symbol = { key: 'node', label: '함수·클래스·API 주소' };
const fromTo = [
  { key: 'node', label: '시작' },
  { key: 'to', label: '도착' }
];
const file = { key: 'node', label: '파일' };
const GROUPS: Array<{ name: string; tools: Tool[] }> = [
  {
    name: '코드 하나 살펴보기',
    tools: [
      { id: 'affected', label: '바꾸면 영향받는 곳', about: '이 코드를 고치면 영향을 받을 수 있는 코드를 4단계까지 거슬러 찾습니다.', fields: [symbol] },
      { id: 'callers', label: '부르는 곳', about: '이 코드를 호출하는 줄을 모두 찾고, 글자 검색 결과와 비교합니다.', fields: [symbol] },
      { id: 'callees', label: '안에서 부르는 것', about: '이 코드가 호출하는 것을 찾습니다.', fields: [symbol] },
      { id: 'tests', label: '테스트', about: '이 코드를 직접 부르는 테스트의 위치를 찾습니다.', fields: [symbol] },
      { id: 'explain', label: '연결 설명', about: '이 코드가 무엇과 어떻게 연결되는지 글로 보여줍니다.', fields: [symbol] }
    ]
  },
  {
    name: '둘 사이와 파일',
    tools: [
      { id: 'path', label: '가장 짧은 연결', about: '두 코드가 어떻게 이어지는지 찾습니다. API 주소와 모델 사이도 됩니다.', fields: fromTo },
      { id: 'chain', label: '호출 순서', about: '시작에서 도착까지 호출만 따라갑니다. 줄마다 실제 코드가 나옵니다.', fields: fromTo },
      { id: 'importers', label: '이 파일을 쓰는 파일', about: '이 파일을 import하는 파일을 찾습니다.', fields: [file] },
      { id: 'outline', label: '파일 목차', about: '파일에 든 함수와 클래스를 줄 번호와 함께 보여줍니다.', fields: [file] },
      { id: 'query', label: '낱말로 주변 모으기', about: '낱말이 든 코드와 그 주변을 모읍니다. 코드 이름에 쓰인 영어 낱말로 찾으세요.', fields: [{ key: 'text', label: '찾을 낱말', plain: true }] }
    ]
  },
  {
    name: '프로젝트 전체',
    tools: [
      { id: 'god-nodes', label: '가장 많이 연결된 코드', about: '연결이 많은 순서로 30개를 보여줍니다.' },
      { id: 'cycles', label: '순환 import', about: '서로를 import하며 도는 파일 묶음을 찾습니다.' },
      { id: 'diagnose', label: '그래프 점검', about: '그래프에 빠지거나 겹친 연결이 있는지 봅니다.' },
      { id: 'benchmark', label: '토큰 절약량', about: '코드를 통째로 읽을 때와 그래프를 쓸 때의 토큰 수를 어림해 비교합니다.' }
    ]
  },
  {
    name: '내보내기',
    tools: [
      { id: 'callflow', label: '호출 흐름 문서', about: '묶음별 호출 흐름도와 표를 담은 웹 문서를 만듭니다.', opens: 'page' },
      { id: 'html', label: '지도', about: '브라우저에서 여는 지도를 만듭니다.', opens: 'page' },
      { id: 'tree', label: '폴더 트리', about: '폴더, 파일, 함수를 펼쳐 보는 웹 문서를 만듭니다.', opens: 'page' },
      { id: 'obsidian', label: 'Obsidian', about: '코드마다 노트 한 개씩 든 Obsidian 보관함을 만듭니다. 노트가 수천 개일 수 있습니다.', opens: 'folder' },
      { id: 'wiki', label: '위키', about: '묶음마다 Markdown 글을 만듭니다.', opens: 'folder' },
      { id: 'graphml', label: 'GraphML', about: 'Gephi나 yEd에서 여는 파일을 만듭니다.', opens: 'file' },
      { id: 'neo4j', label: 'Neo4j', about: 'Neo4j에 넣는 Cypher 파일을 만듭니다. 서버로 보내지는 않습니다.', opens: 'file' }
    ]
  },
  {
    name: 'GitHub · AI',
    tools: [
      { id: 'prs', label: 'PR 현황', about: '열린 PR의 CI와 리뷰 상태를 gh로 GitHub에서 읽어 옵니다.' },
      { id: 'prs-conflicts', label: '겹치는 PR', about: '같은 묶음의 코드를 고치는 PR을 찾습니다. PR마다 GitHub에 물어 시간이 걸립니다. 고친 파일이 300개를 넘는 PR은 GitHub가 목록을 주지 않아 빠집니다.' },
      { id: 'prs-worktrees', label: '워크트리와 PR', about: '워크트리마다 어떤 PR이 열려 있는지 보여줍니다.' },
      { id: 'label', label: 'AI로 묶음 이름 짓기', about: 'Claude Code가 묶음마다 알아보기 쉬운 이름을 붙입니다.' }
    ]
  }
];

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

interface FieldProps {
  label: string;
  plain?: boolean;
  wantsFile: boolean;
  value: ToolValue;
  onChange: (value: ToolValue) => void;
  onSearch: (query: string) => Promise<SearchHit[]>;
  onSubmit: () => void;
}

function Field({ label, plain, wantsFile, value, onChange, onSearch, onSubmit }: FieldProps) {
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [focused, setFocused] = useState(false);
  const query = value.id ? '' : value.text.trim();

  useEffect(() => {
    if (plain || !focused || query.length < 2) {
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
  }, [plain, focused, query, onSearch]);

  return (
    <div className="gs-chat-field">
      <label className="gs-tools-field">
        <span className="gs-chat-label">{label}</span>
        <input
          className="gs-select"
          value={value.text}
          placeholder={plain ? 'payment refund' : '이름을 입력하고 목록에서 고르세요'}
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
    if (!naming || accounts.length) return;
    bridge
      .request('tools.options', {})
      .then((options) => {
        setAccounts(options.accounts);
        setAccount(options.accounts[0] ?? '');
      })
      .catch(() => {});
  }, [bridge, naming, accounts.length]);

  // In the narrow sidebar the answer lands below the fold.
  useEffect(() => {
    if (result) shown.current?.scrollIntoView({ block: 'start' });
  }, [result]);

  const choose = (next: Tool): void => {
    run.current += 1;
    setBusy(false);
    setResult(null);
    setTool(next);
  };

  const ready = (tool.fields ?? []).every((field) => values[field.key]?.text.trim()) && (!naming || account !== '');

  const start = async (): Promise<void> => {
    if (!ready || busy) return;
    const own = ++run.current;
    setBusy(true);
    setResult(null);
    try {
      const request = {
        workspaceId,
        tool: tool.id,
        values: Object.fromEntries((tool.fields ?? []).map((field) => [field.key, values[field.key]])),
        ...(naming && { account, confirmed: true })
      };
      let answer = await bridge.request('tools.run', request);
      while (answer.pending && own === run.current) answer = await bridge.request('tools.run', request);
      if (own !== run.current) return;
      setResult(answer);
      if (naming && answer.ok) onNamed();
    } catch (err) {
      if (own === run.current) setResult({ ok: false, output: err instanceof Error ? err.message : '실행하지 못했습니다' });
    } finally {
      if (own === run.current) setBusy(false);
    }
  };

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
          {tool.fields?.map((field) => (
            <Field
              key={`${tool.id}-${field.key}`}
              label={field.label}
              plain={field.plain}
              wantsFile={wantsFile}
              value={values[field.key] ?? { text: '' }}
              onChange={(value) => setValues((prev) => ({ ...prev, [field.key]: value }))}
              onSearch={onSearch}
              onSubmit={() => void start()}
            />
          ))}
          {naming && (
            <label className="gs-tools-field">
              <span className="gs-chat-label">Claude 계정 폴더</span>
              <select className="gs-select" data-tip="이름을 지을 때 쓸 Claude 계정입니다. 그 계정의 사용량을 씁니다." value={account} onChange={(e) => setAccount(e.target.value)}>
                {accounts.map((name) => (
                  <option key={name} value={name}>
                    ~/{name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button type="button" className="gs-btn gs-btn--primary" data-tip={ready ? '위에 고른 작업을 실행합니다.' : '위 칸을 먼저 채우세요.'} disabled={!ready || busy} onClick={() => void start()}>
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
