import { fetchPlaystyles } from '../api/endpoints'
import { ApiError } from '../api/client'
import { cachePlaystyles, forgetPlaystyles, getCachedPlaystyles, getToken, setPlaystylesSeen } from '../storage/repo'
import type { PlaystylesResponse } from '../stats/playstyles'
import type { GroupKey } from '../types'

export type PlaystylesLoad =
  | { kind: 'fresh'; data: PlaystylesResponse }
  | { kind: 'cached'; data: PlaystylesResponse }
  | { kind: 'offline' }
  /** No access (any more): removed from the group, group gone, or logged out meanwhile. */
  | { kind: 'gone' }

/**
 * Fetches a group's playstyle snapshot and keeps the per-group cache in step with what the server allows.
 * `markSeen` records the cut-off as opened (the screen does; the group page only peeks for the notice).
 */
export async function loadPlaystyles(key: GroupKey, serverId: number, markSeen: boolean): Promise<PlaystylesLoad> {
  try {
    const data = await fetchPlaystyles(serverId)
    // A logout while the request ran must not bring the previous account's numbers back.
    if ((await getToken()) === null) return { kind: 'gone' }
    await cachePlaystyles(key, data)
    if (markSeen) await setPlaystylesSeen(key, data.cutoff)
    return { kind: 'fresh', data }
  } catch (err) {
    if (err instanceof ApiError && (err.status === 403 || err.status === 404)) {
      await forgetPlaystyles(key)
      return { kind: 'gone' }
    }
    const cached = await getCachedPlaystyles(key)
    return cached ? { kind: 'cached', data: cached } : { kind: 'offline' }
  }
}
