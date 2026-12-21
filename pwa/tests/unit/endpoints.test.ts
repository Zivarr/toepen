import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'
import { createSyncRequest, uploadGame } from '../../src/api/endpoints'
import type { GameUpload } from '../../src/types'

// Stored by a version that did not guard against the phone clock moving back; the API rejects a negative duration.
const stored: GameUpload = {
  id: 'g1', group_id: 5, started_at: '2026-12-21T20:00:00+01:00', duration_ms: -6000,
  max_penalty_points: 10, ended_early: true, winner: null, players: [],
}

function captureBody(reply: unknown) {
  const sent: { duration_ms?: number; games?: { duration_ms: number }[] }[] = []
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(init.body as string))
    return new Response(JSON.stringify(reply), { status: 201 })
  })
  return sent
}

afterEach(() => vi.unstubAllGlobals())

it('uploads a stored negative duration as 0', async () => {
  const sent = captureBody({ game: {} })
  await uploadGame(stored)
  expect(sent[0].duration_ms).toBe(0)
})

it('sends a stored negative duration as 0 in a sync request, and leaves others alone', async () => {
  const sent = captureBody({ request: {} })
  await createSyncRequest('Thuis', [stored, { ...stored, id: 'g2', duration_ms: 1234 }])
  expect(sent[0].games!.map((g) => g.duration_ms)).toEqual([0, 1234])
})
