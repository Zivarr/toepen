import { describe, expect, it } from 'vitest'
import {
  formatPct, formatRatio, joinNames, placeLabels, shouldShowNotice, topNames,
  type PlayerStyle, type PlaystylesResponse,
} from '../../src/stats/playstyles'

function player(name: string, over: Partial<PlayerStyle> = {}): PlayerStyle {
  return {
    name, games: 1, wins: 0, anitas: 0, rounds: 10, klops: 3, klops_per_round: 0.3, klop_rounds: 3, klop_succeeded: 2,
    klop_success: 0.667, klops_near_out: 0, reklops: 0, rounds_with_klop: 5, folded_on_klop: 2, fold_rate: 0.4,
    avg_penalty: 1.5, boers: 0, styles: ['Allrounder'], ...over,
  }
}

function resp(over: Partial<PlaystylesResponse> = {}): PlaystylesResponse {
  return {
    cutoff: '2026-12-04T13:00:00Z', games: 6, new_games: 6, first_game_at: '2026-12-02T11:06:54Z',
    last_game_at: '2026-12-04T11:34:26Z', players: [], ...over,
  }
}

describe('topNames', () => {
  it('returns every player sharing the highest value', () => {
    const ps = [player('A', { fold_rate: 0.5 }), player('B', { fold_rate: 0.7 }), player('C', { fold_rate: 0.7 })]
    expect(topNames(ps, 'fold_rate')).toEqual(['B', 'C'])
  })
  it('ignores null values', () => {
    expect(topNames([player('A', { fold_rate: null }), player('B', { fold_rate: 0.1 })], 'fold_rate')).toEqual(['B'])
  })
  it('skips players under the klop-round minimum', () => {
    const ps = [player('A', { klop_rounds: 2, klop_success: 1 }), player('B', { klop_rounds: 3, klop_success: 0.875 })]
    expect(topNames(ps, 'klop_success', 3)).toEqual(['B'])
  })
  it('is empty when nobody qualifies', () => {
    expect(topNames([], 'klops_per_round')).toEqual([])
  })
})

describe('joinNames', () => {
  it('joins in Dutch', () => {
    expect(joinNames([])).toBe('—')
    expect(joinNames(['A'])).toBe('A')
    expect(joinNames(['A', 'B'])).toBe('A en B')
    expect(joinNames(['A', 'B', 'C'])).toBe('A, B en C')
  })
})

describe('shouldShowNotice', () => {
  it('hides without a response, without games or without new games', () => {
    expect(shouldShowNotice(null, undefined)).toBe(false)
    expect(shouldShowNotice(resp({ games: 0, new_games: 0 }), undefined)).toBe(false)
    expect(shouldShowNotice(resp({ new_games: 0 }), undefined)).toBe(false)
  })
  it('hides once this cut-off was seen', () => {
    expect(shouldShowNotice(resp(), '2026-12-04T13:00:00Z')).toBe(false)
  })
  it('shows for a newer cut-off or when never seen', () => {
    expect(shouldShowNotice(resp(), '2026-11-27T13:00:00Z')).toBe(true)
    expect(shouldShowNotice(resp(), undefined)).toBe(true)
  })
})

describe('placeLabels', () => {
  const bounds = { left: 0, right: 400, top: 0, bottom: 300 }
  const box = (p: { x: number; y: number; w: number }, s: { dx: number; dy: number; anchor: string }) => {
    const left = s.anchor === 'start' ? p.x + s.dx : s.anchor === 'end' ? p.x + s.dx - p.w : p.x - p.w / 2
    return { x0: left, x1: left + p.w, y0: p.y + s.dy - 10, y1: p.y + s.dy + 2 }
  }
  const overlap = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) =>
    a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0

  it('keeps labels of two nearly identical points apart', () => {
    const pts = [{ x: 200, y: 150, w: 40 }, { x: 201, y: 151, w: 40 }]
    const out = placeLabels(pts, bounds)
    expect(overlap(box(pts[0], out[0]), box(pts[1], out[1]))).toBe(false)
  })
  it('puts a label left of a dot at the right edge', () => {
    const out = placeLabels([{ x: 395, y: 150, w: 40 }], bounds)
    expect(out[0].anchor).toBe('end')
  })
  it('avoids obstacles', () => {
    const out = placeLabels([{ x: 100, y: 100, w: 40 }], bounds, [{ x0: 105, x1: 160, y0: 90, y1: 110 }])
    expect(out[0].anchor).not.toBe('start')
  })
})

describe('formatting', () => {
  it('formats percentages and ratios in Dutch', () => {
    expect(formatPct(null)).toBe('–')
    expect(formatPct(0.393)).toBe('39%')
    expect(formatPct(1)).toBe('100%')
    expect(formatRatio(null)).toBe('–')
    expect(formatRatio(0.4)).toBe('0,40')
  })
})
