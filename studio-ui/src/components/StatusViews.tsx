import { AlertTriangle, RefreshCw, Terminal } from 'lucide-react';

interface EmptyGraphViewProps {
  title?: string;
  message: string;
  onRefresh?: () => void;
  onRunScan?: () => void;
  isSyncing?: boolean;
  /** The command that makes a graph; of no use when there is one that cannot be opened. */
  showsCommand?: boolean;
}

export function EmptyGraphView({
  title = 'No Graphify Index Found',
  message,
  onRefresh,
  onRunScan,
  isSyncing = false,
  showsCommand = true
}: EmptyGraphViewProps) {
  return (
    <div className="gs-status-center">
      <section className="gs-status-card" aria-label={title}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Terminal size={18} aria-hidden="true" />
          <h2 style={{ margin: 0, fontSize: 15 }}>{title}</h2>
        </div>
        <p style={{ margin: 0, color: 'var(--gs-muted)' }}>{message}</p>
        {showsCommand && <div className="gs-code-block">graphify extract . --code-only</div>}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {onRunScan && (
            <button
              type="button"
              className="gs-btn gs-btn--primary"
              data-tip="이 프로젝트를 처음부터 분석합니다. 끝나면 화면이 바로 나옵니다." onClick={onRunScan}
              disabled={isSyncing}
            >
              <RefreshCw size={13} className={isSyncing ? 'gs-spin' : undefined} aria-hidden="true" />
              <span>{isSyncing ? 'Scanning...' : 'Run Graphify Scan'}</span>
            </button>
          )}
          {onRefresh && (
            <button
              type="button"
              className={onRunScan ? 'gs-btn' : 'gs-btn gs-btn--primary'}
              data-tip="다시 분석하지 않고, 저장된 분석 결과만 새로 읽습니다."
              onClick={onRefresh}
              disabled={isSyncing}
            >
              <RefreshCw size={13} aria-hidden="true" />
              <span>Retry Load</span>
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

export function LoadingView({ label = 'Indexing Graphify knowledge graph...' }: { label?: string }) {
  return (
    <div className="gs-status-center" role="status" aria-live="polite">
      <div className="gs-status-card" style={{ alignItems: 'center', textAlign: 'center' }}>
        <RefreshCw size={20} aria-hidden="true" />
        <p style={{ margin: 0 }}>{label}</p>
      </div>
    </div>
  );
}

export function ErrorBanner({
  error,
  onRetry,
  onDismiss
}: {
  error: string;
  onRetry?: () => void;
  onDismiss?: () => void;
}) {
  return (
    <div className="gs-error-banner" role="alert">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minInlineSize: 0 }}>
        <AlertTriangle size={15} aria-hidden="true" />
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {error}
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
        {onRetry && (
          <button type="button" className="gs-mini-btn" data-tip="저장된 분석 결과를 다시 읽어 봅니다." onClick={onRetry}>
            Retry
          </button>
        )}
        {onDismiss && (
          <button type="button" className="gs-mini-btn" data-tip="이 알림을 닫습니다." onClick={onDismiss}>
            Dismiss
          </button>
        )}
      </div>
    </div>
  );
}
