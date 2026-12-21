import type { HostBridge } from './../protocol';
import { Pin, Trash2, X } from 'lucide-react';
import { ChatTransferMenu } from './ChatTransferMenu.js';

export interface PinnedNodeItem {
  id: string;
  label: string;
}

interface PinBasketBarProps {
  bridge: HostBridge;
  workspaceId: string;
  pinnedNodes: PinnedNodeItem[];
  language?: string | null;
  folder?: string | null;
  onRemove: (nodeId: string) => void;
  onClear: () => void;
  onSelectNode?: (nodeId: string) => void;
  onToast: (msg: string) => void;
}

export function PinBasketBar({
  bridge,
  workspaceId,
  pinnedNodes,
  language,
  folder,
  onRemove,
  onClear,
  onSelectNode,
  onToast
}: PinBasketBarProps) {
  if (pinnedNodes.length === 0) return null;

  // The leading dot graphify puts on methods says nothing here.
  const nameOf = (label: string) => label.replace(/^\./, '');

  return (
    <div className="gs-pin-basket" role="region" aria-label="고정한 코드">
      <div className="gs-pin-basket-head" data-tip="눌러서 고정한 코드입니다. 에이전트에게 함께 물어볼 수 있습니다.">
        <Pin size={13} aria-hidden="true" />
        <span>고정</span>
        <span className="gs-pin-count">{pinnedNodes.length}</span>
      </div>

      <div className="gs-pin-chip-list">
        {pinnedNodes.map((item) => (
          <span key={item.id} className="gs-pin-chip">
            <button type="button" className="gs-pin-chip-label" onClick={() => onSelectNode?.(item.id)} data-tip={`${nameOf(item.label)}\n눌러서 자세히 봅니다.`}>
              {nameOf(item.label)}
            </button>
            <button type="button" className="gs-pin-chip-remove" data-tip="고정을 풉니다." aria-label={`${nameOf(item.label)} 고정 풀기`} onClick={() => onRemove(item.id)}>
              <X size={11} aria-hidden="true" />
            </button>
          </span>
        ))}
      </div>

      <div className="gs-pin-basket-actions">
        <ChatTransferMenu
          bridge={bridge}
          workspaceId={workspaceId}
          packetRequest={{
            workspaceId,
            kind: 'pinned',
            nodeIds: pinnedNodes.map((n) => n.id),
            language: language || undefined,
            folder: folder || undefined
          }}
          defaultTemplate="trace"
          compact
          placement="up"
          label="묻기"
          onToast={onToast}
        />
        <button type="button" className="gs-pin-clear" onClick={onClear} data-tip="고정한 코드를 모두 풉니다." aria-label="고정 모두 풀기">
          <Trash2 size={12} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
