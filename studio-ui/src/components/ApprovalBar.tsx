// Written for this plugin: what an agent asks to do that changes something, held until the person answers.
import { useState } from 'react';
import { Bot } from 'lucide-react';
import type { AgentApproval } from './../protocol';

interface ApprovalBarProps {
  approvals: AgentApproval[];
  onAnswer: (token: string, allow: boolean) => Promise<void>;
}

const projectName = (project: string): string =>
  project.startsWith('merged:')
    ? project
        .slice('merged:'.length)
        .split(',')
        .map((part) => decodeURIComponent(part).split('/').pop())
        .join(' + ')
    : project.split('/').pop() || project;

export function ApprovalBar({ approvals, onAnswer }: ApprovalBarProps) {
  const [busy, setBusy] = useState<string | null>(null);
  if (!approvals.length) return null;

  const answer = async (token: string, allow: boolean): Promise<void> => {
    setBusy(token);
    try {
      await onAnswer(token, allow);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="gs-approvals" role="region" aria-label="에이전트 요청">
      {approvals.map((item) => (
        <div key={item.token} className="gs-approval">
          <Bot size={14} aria-hidden="true" />
          <div className="gs-approval-text">
            <strong>
              에이전트가 실행하려 합니다: {item.what} · {projectName(item.project)}
            </strong>
            {item.detail && <span className="gs-approval-detail">{item.detail}</span>}
          </div>
          <button
            type="button"
            className="gs-btn gs-btn--primary"
            disabled={busy === item.token}
            data-tip="에이전트가 이 작업을 실행하게 합니다."
            onClick={() => void answer(item.token, true)}
          >
            허용
          </button>
          <button
            type="button"
            className="gs-btn"
            disabled={busy === item.token}
            data-tip="실행하지 않습니다. 에이전트에는 허용하지 않았다고 전합니다."
            onClick={() => void answer(item.token, false)}
          >
            거절
          </button>
        </div>
      ))}
    </div>
  );
}
