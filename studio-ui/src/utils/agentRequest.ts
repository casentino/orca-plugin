/** How long after an agent asks a just-opened tab still shows it: opening the window takes a few seconds. */
export const FRESH_REQUEST_MS = 30_000;

/**
 * Whether a tab in the Graph Studio window applies the agent's newest request. `last` is the token
 * it saw before, or undefined on its first poll. Then only a request made shortly before the tab
 * loaded (the one that opened it) or after counts, however late that first poll comes: a hidden
 * window does not poll. `own` is the tab's own project: a request for another one is that tab's,
 * and a tab that does not know its project yet takes nothing.
 */
export function requestToApply(
  last: string | null | undefined,
  request: { token: string; at?: number; payload?: { workspaceId?: string } } | null | undefined,
  loadedAt: number,
  own?: string | null
): boolean {
  if (!request) return false;
  if (own !== undefined && (!own || request.payload?.workspaceId !== own)) return false;
  if (last === undefined) return typeof request.at === 'number' && request.at > loadedAt - FRESH_REQUEST_MS;
  return request.token !== last;
}
