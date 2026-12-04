import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../../src/storage/db'
import { cachePlaystyles, clearAuth, getCachedPlaystyles, getPlaystylesSeen, setPlaystylesSeen, setToken } from '../../src/storage/repo'
import { ApiError, NetworkError } from '../../src/api/client'
import type { PlaystylesResponse } from '../../src/stats/playstyles'

const fetchPlaystyles = vi.fn()
vi.mock('../../src/api/endpoints', () => ({ fetchPlaystyles: (id: number) => fetchPlaystyles(id) }))

const { loadPlaystyles } = await import('../../src/sync/playstyles')

const resp: PlaystylesResponse = {
  cutoff: '2026-12-04T13:00:00Z', games: 1, new_games: 1, first_game_at: null, last_game_at: null, players: [],
}
const old: PlaystylesResponse = { ...resp, cutoff: '2026-11-27T13:00:00Z' }

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  await setToken('t')
  fetchPlaystyles.mockReset()
})

describe('loadPlaystyles', () => {
  it('caches a fresh response and marks it seen when asked', async () => {
    fetchPlaystyles.mockResolvedValue(resp)
    expect(await loadPlaystyles('server:5', 5, true)).toEqual({ kind: 'fresh', data: resp })
    expect(await getCachedPlaystyles('server:5')).toEqual(resp)
    expect(await getPlaystylesSeen('server:5')).toBe(resp.cutoff)
  })

  it('does not mark seen when not asked', async () => {
    fetchPlaystyles.mockResolvedValue(resp)
    await loadPlaystyles('server:5', 5, false)
    expect(await getPlaystylesSeen('server:5')).toBeUndefined()
  })

  it('falls back to the cache when offline', async () => {
    await cachePlaystyles('server:5', old)
    fetchPlaystyles.mockRejectedValue(new NetworkError())
    expect(await loadPlaystyles('server:5', 5, true)).toEqual({ kind: 'cached', data: old })
  })

  it('reports offline without a cache', async () => {
    fetchPlaystyles.mockRejectedValue(new NetworkError())
    expect(await loadPlaystyles('server:5', 5, true)).toEqual({ kind: 'offline' })
  })

  it.each([403, 404])('drops the cache when access is gone (%i)', async (status) => {
    await cachePlaystyles('server:5', old)
    await setPlaystylesSeen('server:5', old.cutoff)
    fetchPlaystyles.mockRejectedValue(new ApiError(status, 'x', 'x'))
    expect(await loadPlaystyles('server:5', 5, true)).toEqual({ kind: 'gone' })
    expect(await getCachedPlaystyles('server:5')).toBeUndefined()
    expect(await getPlaystylesSeen('server:5')).toBeUndefined()
  })

  it('does not write the cache when the user logged out during the request', async () => {
    let resolve: (r: PlaystylesResponse) => void = () => {}
    fetchPlaystyles.mockReturnValue(new Promise((r) => (resolve = r)))
    const pending = loadPlaystyles('server:5', 5, true)
    await clearAuth()
    resolve(resp)
    expect((await pending).kind).toBe('gone')
    expect(await getCachedPlaystyles('server:5')).toBeUndefined()
    expect(await getPlaystylesSeen('server:5')).toBeUndefined()
  })
})
