import type { HostBridge, HostCapabilities, LinkedNodeRef, NodeDetail } from './../protocol';
import { useState } from 'react';
import { ArrowLeft, ExternalLink, FileCode2, Flame, ListTree, Pin, StickyNote, X } from 'lucide-react';
import { NoteEditor, NoteStrip } from './NoteEditor.js';
import { lineOf } from '../utils/backStack.js';
import { ChatTransferMenu } from './ChatTransferMenu.js';

interface InspectorDrawerProps {
  bridge: HostBridge;
  workspaceId: string;
  language?: string | null;
  folder?: string | null;
  detail: NodeDetail | null;
  loading: boolean;
  capabilities: HostCapabilities;
  isPinned: boolean;
  onTogglePin: (nodeId: string, label: string) => void;
  onClose: () => void;
  onOpenEditor: (sourceFile: string, line?: number) => void;
  onBlastRadius: (nodeId: string) => void;
  onShowFlow: (nodeId: string) => void;
  onSelectNeighbor: (nodeId: string) => void;
  onToast: (message: string) => void;
  /** The note on this code; empty when there is none. */
  note: string;
  onSetNote: (id: string, text: string) => void;
  /** The comment above it in the source, if any. */
  comment?: string | null;
  /** The code shown before moving here from a linked one; null when there is nothing to go back to. */
  back?: string | null;
  onBack?: () => void;
}

function renderGroupList(
  heading: string,
  groups: Record<string, LinkedNodeRef[]>,
  onSelectNeighbor: (id: string) => void,
  onOpenEditor: (sourceFile: string, line?: number) => void
) {
  const entries = Object.entries(groups);
  if (entries.length === 0) return null;

  return (
    <div className="gs-relation-group">
      <div className="gs-relation-heading">{heading}</div>
      {entries.map(([relation, refs]) => (
        <div key={relation} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ fontSize: 11, color: 'var(--gs-accent)', fontWeight: 600 }}>
            {relation} ({refs.length})
          </div>
          {refs.slice(0, 15).map((ref, idx) => (
            <div key={`${ref.id}-${idx}`} className="gs-row-item">
            <button
              type="button"
              className="gs-row-btn"
              data-tip={`이 코드로 옮겨 가서 봅니다.${ref.confidence === 'INFERRED' ? '\nINFERRED는 이름으로 짐작한 연결입니다.' : ''}`}
              onClick={() => onSelectNeighbor(ref.id)}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, inlineSize: '100%' }}>
                <span style={{ fontWeight: 500 }}>{ref.label}</span>
                <span
                  style={{
                    fontSize: 10,
                    color: ref.confidence === 'INFERRED' ? 'var(--gs-inferred)' : 'var(--gs-extracted)'
                  }}
                >
                  {ref.confidence}
                </span>
              </div>
              {ref.sourceFile && (
                <span style={{ fontFamily: 'var(--gs-font-mono)', fontSize: 10.5, color: 'var(--gs-muted)' }}>
                  {ref.sourceFile}
                  {ref.sourceLocation ? `:${ref.sourceLocation}` : ''}
                </span>
              )}
            </button>
            {ref.sourceFile && (
              <button
                type="button"
                className="gs-row-open"
                data-tip={`편집기에서 이 코드가 있는 곳을 엽니다.\n${ref.sourceFile}${ref.sourceLocation ? `:${ref.sourceLocation}` : ''}`}
                aria-label={`${ref.label} 파일 열기`}
                onClick={() => onOpenEditor(ref.sourceFile!, lineOf(ref.sourceLocation))}
              >
                <FileCode2 size={13} aria-hidden="true" />
              </button>
            )}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function InspectorDrawer({
  bridge,
  workspaceId,
  language,
  folder,
  detail,
  loading,
  capabilities,
  isPinned,
  onTogglePin,
  onClose,
  onOpenEditor,
  onBlastRadius,
  onShowFlow,
  onSelectNeighbor,
  onToast,
  note,
  onSetNote,
  comment,
  back,
  onBack
}: InspectorDrawerProps) {
  const [writing, setWriting] = useState<string | null>(null);
  if (!detail && !loading) return null;

  return (
    <aside className="gs-drawer" aria-label="Node Inspector">
      <div className="gs-drawer-header">
        <div style={{ minInlineSize: 0 }}>
          <h2 style={{ margin: 0, fontSize: 14, wordBreak: 'break-word' }}>
            {loading ? 'Loading node...' : detail?.label}
          </h2>
          {detail?.sourceFile && (
            <div
              style={{
                fontFamily: 'var(--gs-font-mono)',
                fontSize: 11,
                color: 'var(--gs-muted)',
                wordBreak: 'break-all',
                marginBlockStart: 2
              }}
            >
              {detail.sourceFile}
              {detail.sourceLocation ? `:${detail.sourceLocation}` : ''}
            </div>
          )}
        </div>
        {back && onBack && (
          <button type="button" className="gs-btn" onClick={onBack} data-tip={`누르기 전에 보던 ${back}(으)로 돌아갑니다. 그림과 흐름도 그때로 돌아갑니다.`} aria-label={`${back}(으)로 돌아가기`}>
            <ArrowLeft size={14} aria-hidden="true" />
            <span>이전</span>
          </button>
        )}
        <button type="button" className="gs-btn" onClick={onClose} data-tip="코드 상세를 닫습니다." aria-label="Close inspector">
          <X size={14} aria-hidden="true" />
        </button>
      </div>

      {detail && !loading && (
        <div className="gs-drawer-body">
          {comment && (
            <div className="gs-code-comment" data-tip="소스 코드에 적힌 주석입니다.">
              {comment}
            </div>
          )}
          {writing === detail.id ? (
            <NoteEditor
              label={detail.label}
              text={note}
              onSave={(text) => {
                setWriting(null);
                onSetNote(detail.id, text);
              }}
              onCancel={() => setWriting(null)}
            />
          ) : note ? (
            <NoteStrip className="gs-note-strip--open" text={note} onEdit={() => setWriting(detail.id)} />
          ) : (
            <button type="button" className="gs-btn" data-tip="이 코드에 메모를 남깁니다. 이 코드가 나오는 모든 그림과 흐름에 보입니다." onClick={() => setWriting(detail.id)}>
              <StickyNote size={13} aria-hidden="true" />
              <span>메모 남기기</span>
            </button>
          )}
          <div className="gs-tag-row">
            <span className="gs-tag">{detail.communityLabel}</span>
            <span className="gs-tag">{detail.fileType}</span>
            <span className="gs-tag">deg {detail.degree}</span>
            {detail.isCallable && <span className="gs-tag">callable</span>}
            {detail.isExternal && <span className="gs-tag">external</span>}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            <button type="button" className="gs-btn gs-btn--active" data-tip="이 코드가 실행하는 것을 순서대로 봅니다." onClick={() => onShowFlow(detail.id)}>
              <ListTree size={13} aria-hidden="true" />
              <span>흐름</span>
            </button>
            {detail.sourceFile && (
              <button
                type="button"
                className="gs-btn gs-btn--primary"
                onClick={() => onOpenEditor(detail.sourceFile!, detail.line)}
                data-tip={capabilities.lineJump ? '편집기에서 이 코드가 있는 줄을 엽니다.' : '편집기에서 파일을 엽니다. 줄 번호는 복사됩니다.'}
              >
                <ExternalLink size={13} aria-hidden="true" />
                <span>Open in Editor</span>
              </button>
            )}

            <button type="button" className="gs-btn" data-tip="이 코드를 고치면 영향을 받을 수 있는 곳을 그림으로 봅니다." onClick={() => onBlastRadius(detail.id)}>
              <Flame size={13} aria-hidden="true" />
              <span>Blast Radius</span>
            </button>

            <button
              type="button"
              className={`gs-btn${isPinned ? ' gs-btn--active' : ''}`}
              data-tip={isPinned ? '모아 둔 목록에서 뺍니다.' : '아래쪽 목록에 모아 둡니다. 모은 코드를 한꺼번에 AI에게 보낼 수 있습니다.'} aria-pressed={isPinned}
              onClick={() => onTogglePin(detail.id, detail.label)}
            >
              <Pin size={13} aria-hidden="true" />
              <span>{isPinned ? 'Unpin' : 'Pin'}</span>
            </button>

            <ChatTransferMenu
              bridge={bridge}
              workspaceId={workspaceId}
              packetRequest={{
                workspaceId,
                kind: 'node',
                nodeId: detail.id,
                language: language || undefined,
                folder: folder || undefined
              }}
              defaultTemplate="explain"
              onToast={onToast}
            />
          </div>

          {renderGroupList('Incoming', detail.incoming, onSelectNeighbor, onOpenEditor)}
          {renderGroupList('Outgoing', detail.outgoing, onSelectNeighbor, onOpenEditor)}
        </div>
      )}
    </aside>
  );
}
