import type { WorkspaceInfo } from './../protocol';

/** Always follow the host-prioritized (focused/active) workspace at index 0. */
export function selectInitialWorkspaceId(workspaces: WorkspaceInfo[]): string | undefined {
  return workspaces[0]?.id;
}

export type WorkspaceRow =
  | { kind: 'workspace'; ws: WorkspaceInfo; depth: 0 | 1; label: string }
  | { kind: 'project'; key: string; label: string };

const branchName = (ws: WorkspaceInfo): string => ws.branch?.replace(/^refs\/heads\//, '') || ws.name;

/**
 * Lists each repository once, with its linked worktrees under it. Repositories keep the
 * order they arrive in (the focused one first); worktrees under one are sorted by branch.
 * A repository whose own checkout is not open gets a heading row instead.
 */
export function workspaceTree(workspaces: WorkspaceInfo[]): WorkspaceRow[] {
  const groups = new Map<string, WorkspaceInfo[]>();
  for (const ws of workspaces) {
    const key = ws.projectId ? `project:${ws.projectId}` : `own:${ws.id}`;
    groups.set(key, [...(groups.get(key) ?? []), ws]);
  }
  const rows: WorkspaceRow[] = [];
  for (const [key, members] of groups) {
    if (members.length === 1 && members[0].isMain !== false) {
      rows.push({ kind: 'workspace', ws: members[0], depth: 0, label: members[0].name });
      continue;
    }
    const main = members.find((ws) => ws.isMain !== false);
    if (main) rows.push({ kind: 'workspace', ws: main, depth: 0, label: main.name });
    else rows.push({ kind: 'project', key, label: members[0].project || members[0].name });
    members
      .filter((ws) => ws !== main)
      .map((ws) => ({ ws, label: branchName(ws) }))
      .sort((a, b) => a.label.localeCompare(b.label))
      .forEach(({ ws, label }) => rows.push({ kind: 'workspace', ws, depth: 1, label }));
  }
  return rows;
}
