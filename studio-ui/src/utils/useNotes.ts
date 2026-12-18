// The notes of the workspace on screen, read again when the window comes back into focus (an agent may have written some).
import { useCallback, useEffect, useRef, useState } from 'react';
import type { HostBridge } from './../protocol';
import type { NoteMap, OrphanNote } from './notes.js';

export function useNotes(bridge: HostBridge, workspaceId: string | null, revision: unknown, onError: (message: string) => void) {
  const [notes, setNotes] = useState<NoteMap>({});
  const [orphans, setOrphans] = useState<OrphanNote[]>([]);
  const asked = useRef(0);
  const load = useCallback(() => {
    const ticket = ++asked.current;
    if (!workspaceId || workspaceId.startsWith('document:')) {
      setNotes({});
      setOrphans([]);
      return;
    }
    bridge
      .request('notes.list', { workspaceId })
      .then((found) => {
        if (ticket !== asked.current) return;
        setNotes(found.notes);
        setOrphans(found.orphans);
      })
      .catch(() => {});
  }, [bridge, workspaceId]);
  useEffect(() => {
    load();
  }, [load, revision]);
  useEffect(() => {
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [load]);
  const setNote = useCallback(
    (id: string, text: string) => {
      if (!workspaceId) return;
      // Shown at once; read back from disk after.
      setNotes((prev) => {
        const next = { ...prev };
        if (text.trim()) next[id] = { text: text.trim(), updatedAt: Date.now() };
        else delete next[id];
        return next;
      });
      bridge
        .request('notes.set', { workspaceId, id, text })
        .catch((err) => onError(err instanceof Error ? err.message : '메모를 저장하지 못했습니다'))
        .finally(load);
    },
    [bridge, workspaceId, load, onError]
  );
  const removeOrphan = useCallback(
    (key: string) => {
      setOrphans((prev) => prev.filter((o) => o.key !== key));
      bridge.request('notes.remove', { key }).catch(() => {}).finally(load);
    },
    [bridge, load]
  );
  return { notes, orphans, setNote, removeOrphan };
}
