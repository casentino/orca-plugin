// Written for this plugin: while a saved view is being changed, a bar says which one, and saves the change into it or puts it back.
import { useState } from 'react';
import { PencilRuler, RotateCcw, Save } from 'lucide-react';

interface SavedEditBarProps {
  name: string;
  /** False on a tab that has nothing to save, such as the saved list itself. */
  canSave: boolean;
  onSave: () => Promise<void>;
  onCancel: () => void;
}

export function SavedEditBar({ name, canSave, onSave, onCancel }: SavedEditBarProps) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="gs-saved-edit-bar" role="status">
      <PencilRuler size={14} aria-hidden="true" />
      <span className="gs-saved-edit-bar-text">
        <strong>「{name}」</strong> 수정 중 <small>탭, 시작점, 핀, 펼친 카드를 바꾼 뒤 변경 저장을 누르세요.</small>
      </span>
      <button type="button" className="gs-btn" data-tip="바꾼 것을 버리고 저장한 그대로 다시 엽니다." disabled={busy} onClick={onCancel}>
        <RotateCcw size={13} aria-hidden="true" />
        <span>취소</span>
      </button>
      <button
        type="button"
        className="gs-btn gs-btn--primary"
        data-tip={canSave ? `지금 화면을 「${name}」에 덮어씁니다. 이름과 메모는 그대로 둡니다.` : '저장할 화면으로 돌아가면 저장할 수 있습니다.'}
        disabled={busy || !canSave}
        onClick={() => {
          setBusy(true);
          void onSave().finally(() => setBusy(false));
        }}
      >
        <Save size={13} aria-hidden="true" />
        <span>변경 저장</span>
      </button>
    </div>
  );
}
