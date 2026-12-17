// Written for this plugin: which version runs, and whether it may bring itself up to date.
import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { HostBridge, UpdateState } from './../protocol';

const COMMAND = 'orca plugin update casentino.graph-studio';

function describe(state: UpdateState): string {
  if (state.checking) return '새 버전이 있는지 확인하는 중입니다…';
  switch (state.status) {
    case 'current':
      return '최신 버전입니다.';
    case 'updated':
      return '새 버전으로 바뀌었습니다.';
    case 'approval':
      return '새 버전이 더 많은 권한을 요청해서 설치하지 않았습니다. 터미널에서 아래 명령을 실행하면 무엇을 요청하는지 보고 승인할 수 있습니다.';
    case 'pinned':
      return '한 커밋에 고정해 설치해서 업데이트할 수 없습니다. --ref main 으로 다시 설치하면 됩니다.';
    case 'skipped':
      return 'Git 주소로 설치한 것이 아니라서 자동으로 업데이트하지 않습니다.';
    case 'failed':
      return '확인하지 못했습니다.';
    default:
      return '아직 확인하지 않았습니다.';
  }
}

export function UpdateSection({ bridge }: { bridge: HostBridge }) {
  const [state, setState] = useState<UpdateState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ask = useCallback(
    (input: { check?: boolean; auto?: boolean }) =>
      bridge.request('studio.update', input).then(
        (next) => {
          setState(next);
          setError(null);
        },
        (err) => setError(err instanceof Error ? err.message : '업데이트 상태를 읽지 못했습니다')
      ),
    [bridge]
  );

  useEffect(() => {
    void ask({});
  }, [ask]);
  const checking = state?.checking ?? false;
  useEffect(() => {
    if (!checking) return;
    const timer = setInterval(() => void ask({}), 1500);
    return () => clearInterval(timer);
  }, [ask, checking]);

  if (!state) return error ? <p className="gs-tools-warning">{error}</p> : null;
  return (
    <section className="gs-tools-form" aria-label="업데이트">
      <strong>업데이트 · 지금 버전 {state.version}</strong>
      <label className="gs-update-auto">
        <input type="checkbox" checked={state.auto} onChange={(e) => void ask({ auto: e.target.checked })} />
        <span>자동으로 업데이트 (열려 있는 동안 1시간에 한 번 확인)</span>
      </label>
      <p className={!checking && (state.status === 'approval' || state.status === 'failed') ? 'gs-tools-warning' : undefined}>
        {describe(state)}
        {!checking && state.checkedAt !== null && ` (${new Date(state.checkedAt).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' })})`}
      </p>
      {!checking && state.status === 'approval' && <code className="gs-update-command">{COMMAND}</code>}
      {!checking && state.status === 'failed' && state.message && <div className="gs-tools-output">{state.message}</div>}
      <button type="button" className="gs-btn" data-tip="새 버전이 있는지 지금 확인하고, 있으면 바로 설치합니다." disabled={checking} onClick={() => void ask({ check: true })}>
        <RefreshCw size={12} aria-hidden="true" />
        <span>{checking ? '확인 중...' : '지금 확인'}</span>
      </button>
      {error && <p className="gs-tools-warning">{error}</p>}
    </section>
  );
}
