/** How long after an agent asks a just-opened panel still shows it: opening the panel takes a few seconds. */
export const FRESH_REQUEST_MS = 30_000;

/**
 * Whether the sidebar panel applies the agent's newest request. `last` is the token it saw before,
 * or undefined on its first poll, when only a request made moments ago (the one that opened it) counts.
 */
export function requestToApply(
  last: string | null | undefined,
  request: { token: string; at?: number } | null | undefined,
  now: number
): boolean {
  if (!request) return false;
  if (last === undefined) return typeof request.at === 'number' && now - request.at < FRESH_REQUEST_MS;
  return request.token !== last;
}
