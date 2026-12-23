import { describe, it, expect } from 'vitest'
import { newGame, apply, isEliminated, isFresh, toUpload, type GameState, type Action } from '../../src/game/engine'

const T0 = Date.UTC(2026, 10, 18, 20, 4, 5)
const mk = (players = ['Alice', 'Bob', 'Charlie'], max = 5) => newGame(players, max, T0)
function run(s: GameState, ...actions: Action[]) {
  const events: ReturnType<typeof apply>['events'] = []
  for (const a of actions) {
    const r = apply(s, a, T0 + 60000)
    s = r.state
    events.push(...r.events)
  }
  return { s, events }
}
const pen = (name: string): Action => ({ type: 'penalty', name })

describe('engine', () => {
  it('initial scores are all zero', () => {
    const s = mk()
    expect(s.scores).toEqual({ Alice: 0, Bob: 0, Charlie: 0 })
    expect(s.roundPoints).toBe(1)
  })
  it('penalty adds round points', () => {
    expect(run(mk(), pen('Alice')).s.scores.Alice).toBe(1)
  })
  it('klop raises round points', () => {
    const { s } = run(mk(), { type: 'klop', name: 'Alice' }, { type: 'klop', name: 'Alice' }, pen('Alice'))
    expect(s.roundPoints).toBe(3)
    expect(s.scores.Alice).toBe(3)
  })
  it('nextRound resets round points to 1 and clears undo', () => {
    const { s, events } = run(mk(), { type: 'klop', name: 'Alice' }, pen('Alice'), { type: 'nextRound' }, { type: 'undo' })
    expect(s.roundPoints).toBe(1)
    expect(s.history).toEqual([])
    expect(s.scores.Alice).toBe(2)
    expect(events).toEqual([{ type: 'undoEmpty' }])
  })
  it('ignores actions for names that are only inherited properties', () => {
    const s0 = mk()
    const r = apply(s0, { type: 'penalty', name: 'constructor' }, 5)
    expect(r.state).toBe(s0)
    expect(r.events).toEqual([])
  })
  it('fold adds round points minus one', () => {
    const { s } = run(mk(), { type: 'klop', name: 'Alice' }, { type: 'klop', name: 'Alice' }, { type: 'fold', name: 'Bob' })
    expect(s.scores.Bob).toBe(2)
  })
  it('fold in a 1-point round adds nothing', () => {
    expect(run(mk(), { type: 'fold', name: 'Bob' }).s.scores.Bob).toBe(0)
  })
  it('boer decreases score and counts boer', () => {
    const { s } = run(mk(), pen('Alice'), { type: 'boer', name: 'Alice' })
    expect(s.scores.Alice).toBe(0)
    expect(s.boer.Alice).toBe(1)
  })
  it('boer can take the score below zero', () => {
    const { s } = run(mk(), { type: 'boer', name: 'Alice' }, { type: 'boer', name: 'Alice' })
    expect(s.scores.Alice).toBe(-2)
    expect(s.boer.Alice).toBe(2)
  })
  it('undo restores scores and boer counts', () => {
    const { s } = run(mk(), pen('Alice'), { type: 'boer', name: 'Alice' }, { type: 'undo' })
    expect(s.scores.Alice).toBe(1)
    expect(s.boer.Alice).toBe(0)
    expect(run(s, { type: 'undo' }).s.scores.Alice).toBe(0)
  })
  it('undo with empty history emits undoEmpty', () => {
    expect(run(mk(), { type: 'undo' }).events).toEqual([{ type: 'undoEmpty' }])
  })
  it('penalty is capped at max and emits eliminated', () => {
    const { s, events } = run(mk(), { type: 'klop', name: 'Alice' }, { type: 'klop', name: 'Alice' }, { type: 'klop', name: 'Alice' }, { type: 'klop', name: 'Alice' }, { type: 'klop', name: 'Alice' }, pen('Alice'))
    expect(s.scores.Alice).toBe(5)
    expect(isEliminated(s, 'Alice')).toBe(true)
    expect(events).toEqual([{ type: 'eliminated', name: 'Alice', anita: true }])
    expect(s.isOver).toBe(false)
  })
  it('game over when one player remains, winner set, gameOver emitted once', () => {
    const acts: Action[] = [...Array(5)].map(() => pen('Alice')).concat([...Array(5)].map(() => pen('Bob')))
    const { s, events } = run(mk(), ...acts)
    expect(s.isOver).toBe(true)
    expect(s.winner).toBe('Charlie')
    expect(s.durationMs).toBe(60000)
    expect(events.filter((e) => e.type === 'gameOver')).toEqual([{ type: 'gameOver', winner: 'Charlie' }])
  })
  it('fold that eliminates the second-to-last player ends the game', () => {
    let s = mk(['A', 'B', 'C'], 3)
    s = run(s, pen('A'), pen('A'), pen('A')).s
    expect(s.isOver).toBe(false)
    s = run(s, { type: 'klop', name: 'C' }, { type: 'klop', name: 'C' }, { type: 'klop', name: 'C' }, { type: 'fold', name: 'B' }).s
    expect(s.scores.B).toBe(3)
    expect(s.isOver).toBe(true)
    expect(s.winner).toBe('C')
  })
  it('max 1 with two players: one penalty ends the game', () => {
    const { s } = run(mk(['A', 'B'], 1), pen('A'))
    expect(s.isOver).toBe(true)
    expect(s.winner).toBe('B')
  })
  it('actions after game over are ignored', () => {
    const { s } = run(mk(['A', 'B'], 1), pen('A'))
    const r = apply(s, pen('B'), T0 + 99999)
    expect(r.state).toBe(s)
    expect(r.events).toEqual([])
  })
  it('actions on eliminated player are ignored', () => {
    const { s } = run(mk(), ...[...Array(5)].map(() => pen('Alice')))
    const r = apply(s, { type: 'boer', name: 'Alice' }, T0)
    expect(r.state).toBe(s)
    expect(r.events).toEqual([])
  })
  it('endEarly ends with no winner and endedEarly true', () => {
    const { s, events } = run(mk(), { type: 'endEarly' })
    expect(s.isOver).toBe(true)
    expect(s.endedEarly).toBe(true)
    expect(s.winner).toBeNull()
    expect(events).toEqual([{ type: 'gameOver', winner: null }])
  })
  it('first knockout sets anita and flags the event', () => {
    const { s, events } = run(mk(['A', 'B', 'C'], 2), pen('A'), pen('A'))
    expect(s.anita).toBe('A')
    expect(events).toEqual([{ type: 'eliminated', name: 'A', anita: true }])
  })
  it('later knockouts do not change anita', () => {
    const { s, events } = run(mk(['A', 'B', 'C', 'D'], 2), pen('A'), pen('A'), pen('B'), pen('B'))
    expect(s.anita).toBe('A')
    expect(events[1]).toEqual({ type: 'eliminated', name: 'B', anita: false })
  })
  it('undo of the first knockout clears anita', () => {
    let { s } = run(mk(['A', 'B', 'C', 'D'], 2), pen('A'), pen('A'))
    s = run(s, { type: 'undo' }).s
    expect(s.anita).toBeNull()
    s = run(s, pen('B'), pen('B')).s
    expect(s.anita).toBe('B')
  })
  it('knockout on a pre-update state without anita still records the anita', () => {
    const old = mk(['A', 'B', 'C'], 2) as unknown as Record<string, unknown>
    delete old.anita
    const { s, events } = run(old as unknown as GameState, pen('A'), pen('A'))
    expect(s.anita).toBe('A')
    expect(events).toEqual([{ type: 'eliminated', name: 'A', anita: true }])
    expect(run(s, { type: 'undo' }).s.anita).toBeNull()
  })
  it('resumed pre-update state with one player already out makes that player the anita', () => {
    const old = mk(['A', 'B', 'C', 'D'], 2) as unknown as Record<string, unknown>
    delete old.anita
    ;(old.scores as Record<string, number>).A = 2
    const { s, events } = run(old as unknown as GameState, pen('B'), pen('B'))
    expect(s.anita).toBe('A')
    expect(events).toEqual([{ type: 'eliminated', name: 'B', anita: false }])
  })
  it('resumed pre-update state with two players already out records no anita', () => {
    const old = mk(['A', 'B', 'C', 'D', 'E'], 2) as unknown as Record<string, unknown>
    delete old.anita
    Object.assign(old.scores as Record<string, number>, { A: 2, B: 2 })
    const { s, events } = run(old as unknown as GameState, pen('C'), pen('C'))
    expect(events).toEqual([{ type: 'eliminated', name: 'C', anita: false }])
    expect(toUpload(s, 'x', 1).players.every((p) => p.is_anita === false)).toBe(true)
  })
  it('endEarly before any knockout leaves anita null', () => {
    expect(run(mk(), { type: 'endEarly' }).s.anita).toBeNull()
  })
  it('endEarly after a knockout keeps anita', () => {
    const { s } = run(mk(['A', 'B', 'C'], 2), pen('A'), pen('A'), { type: 'endEarly' })
    expect(s.anita).toBe('A')
  })
  it('two players: the only knockout is the anita', () => {
    const { s, events } = run(mk(['A', 'B'], 1), pen('A'))
    expect(s.isOver).toBe(true)
    expect(s.winner).toBe('B')
    expect(s.anita).toBe('A')
    expect(events[0]).toEqual({ type: 'eliminated', name: 'A', anita: true })
  })
  it('toUpload flags only the anita', () => {
    const { s } = run(mk(['A', 'B', 'C'], 2), pen('B'), pen('B'), { type: 'endEarly' })
    expect(toUpload(s, 'x', 1).players.map((p) => p.is_anita)).toEqual([false, true, false])
    const none = run(mk(), { type: 'endEarly' }).s
    expect(toUpload(none, 'x', 1).players.every((p) => p.is_anita === false)).toBe(true)
  })
  it('fold counts per player', () => {
    const f = (name: string): Action => ({ type: 'fold', name })
    const { s } = run(mk(), { type: 'klop', name: 'Alice' }, f('Alice'), f('Alice'), f('Bob'))
    expect(s.folds).toEqual({ Alice: 2, Bob: 1, Charlie: 0 })
  })
  it('fold in a 1-point round still counts', () => {
    const { s } = run(mk(), { type: 'fold', name: 'Alice' })
    expect(s.scores.Alice).toBe(0)
    expect(s.folds.Alice).toBe(1)
  })
  it('penalty and boer do not count as folds', () => {
    const { s } = run(mk(), pen('Alice'), { type: 'boer', name: 'Alice' })
    expect(s.folds).toEqual({ Alice: 0, Bob: 0, Charlie: 0 })
  })
  it('undo restores fold counts', () => {
    const { s } = run(mk(), { type: 'fold', name: 'Alice' }, { type: 'undo' })
    expect(s.folds.Alice).toBe(0)
  })
  it('fold on a pre-update state without folds counts from zero', () => {
    const old = mk()
    delete (old as unknown as { folds?: unknown }).folds
    const { s } = run(old, { type: 'fold', name: 'Alice' })
    expect(s.folds.Alice).toBe(1)
    expect(toUpload(s, 'x', 1).players.map((p) => p.fold_count)).toEqual([1, 0, 0])
    expect(run(s, { type: 'undo' }).s.folds.Alice ?? 0).toBe(0)
  })
  it('toUpload maps seats, scores, boer and ended_early', () => {
    const { s } = run(mk(), pen('Bob'), { type: 'boer', name: 'Charlie' }, { type: 'endEarly' })
    const u = toUpload(s, '123e4567-e89b-12d3-a456-426614174000', 7)
    expect(u.id).toBe('123e4567-e89b-12d3-a456-426614174000')
    expect(u.group_id).toBe(7)
    expect(u.players).toEqual([
      { name: 'Alice', final_score: 0, boer_count: 0, fold_count: 0, klop_count: 0, is_anita: false },
      { name: 'Bob', final_score: 1, boer_count: 0, fold_count: 0, klop_count: 0, is_anita: false },
      { name: 'Charlie', final_score: -1, boer_count: 1, fold_count: 0, klop_count: 0, is_anita: false },
    ])
    expect(u.ended_early).toBe(true)
    expect(u.winner).toBeNull()
    expect(u.duration_ms).toBe(60000)
    expect(u.max_penalty_points).toBe(5)
    expect(u.started_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/)
    const off = -new Date(T0).getTimezoneOffset()
    const sign = off >= 0 ? '+' : '-'
    const hh = String(Math.floor(Math.abs(off) / 60)).padStart(2, '0')
    const mm = String(Math.abs(off) % 60).padStart(2, '0')
    expect(u.started_at.endsWith(`${sign}${hh}:${mm}`)).toBe(true)
    expect(new Date(u.started_at).getTime()).toBe(T0)
  })
})

describe('klop count', () => {
  const k = (name: string): Action => ({ type: 'klop', name })
  it('klop raises round points and counts per player', () => {
    const { s } = run(mk(), k('Alice'), k('Alice'), k('Bob'))
    expect(s.roundPoints).toBe(4)
    expect(s.klops).toEqual({ Alice: 2, Bob: 1, Charlie: 0 })
  })
  it('undo of a klop restores round points and count', () => {
    const { s } = run(mk(), k('Alice'), { type: 'undo' })
    expect(s.roundPoints).toBe(1)
    expect(s.klops.Alice).toBe(0)
  })
  it('undo of a penalty after a klop keeps the klop', () => {
    const { s } = run(mk(), k('Alice'), pen('Bob'), { type: 'undo' })
    expect(s.roundPoints).toBe(2)
    expect(s.klops.Alice).toBe(1)
    expect(s.scores.Bob).toBe(0)
  })
  it('klop by an eliminated or unknown player is ignored', () => {
    const before = run(mk(), k('Alice'), k('Alice'), k('Alice'), k('Alice'), pen('Bob')).s
    expect(isEliminated(before, 'Bob')).toBe(true)
    const r1 = apply(before, k('Bob'), T0)
    expect(r1.state).toBe(before)
    expect(r1.events).toEqual([])
    const r2 = apply(before, k('Zed'), T0)
    expect(r2.state).toBe(before)
    expect(before.roundPoints).toBe(5)
  })
  it('klop after game over is ignored', () => {
    const over = run(mk(), { type: 'endEarly' }).s
    expect(apply(over, k('Alice'), T0).state).toBe(over)
  })
  it('toUpload sends klop_count', () => {
    const { s } = run(mk(), k('Bob'), { type: 'endEarly' })
    expect(toUpload(s, 'x', 1).players.map((p) => p.klop_count)).toEqual([0, 1, 0])
  })
  it('klop on a pre-update state without klops counts from zero', () => {
    const old = mk()
    delete (old as unknown as { klops?: unknown }).klops
    const { s } = run(old, k('Alice'))
    expect(s.klops.Alice).toBe(1)
    expect(toUpload(s, 'x', 1).players.map((p) => p.klop_count)).toEqual([1, 0, 0])
    expect(run(s, { type: 'undo' }).s.klops?.Alice ?? 0).toBe(0)
  })
  it('undo of an old snapshot without roundPoints or klops keeps current round points', () => {
    const base = mk()
    const old: GameState = {
      ...base,
      roundPoints: 3,
      scores: { Alice: 3, Bob: 0, Charlie: 0 },
      history: [{ scores: base.scores, boer: base.boer, folds: base.folds, anita: null } as unknown as GameState['history'][number]],
    }
    const { s } = run(old, { type: 'undo' })
    expect(s.roundPoints).toBe(3)
    expect(s.scores.Alice).toBe(0)
    expect(s.klops).toEqual({ Alice: 0, Bob: 0, Charlie: 0 })
  })
})

describe('event log', () => {
  const k = (name: string): Action => ({ type: 'klop', name })
  it('logs actions with round, seat and time', () => {
    const { s } = run(mk(), k('Bob'), pen('Alice'), { type: 'nextRound' }, { type: 'fold', name: 'Charlie' }, { type: 'boer', name: 'Alice' })
    expect(s.log).toEqual([
      { r: 1, t: 'klop', s: 1, ms: 60000 },
      { r: 1, t: 'penalty', s: 0, ms: 60000, p: 2 },
      { r: 2, t: 'fold', s: 2, ms: 60000, p: 0 },
      { r: 2, t: 'boer', s: 0, ms: 60000 },
    ])
  })
  it('p is the capped score change', () => {
    const { s } = run(mk(), pen('Alice'), pen('Alice'), pen('Alice'), pen('Alice'), k('Bob'), k('Bob'), pen('Alice'))
    expect(s.scores.Alice).toBe(5)
    expect(s.log!.at(-1)).toEqual({ r: 1, t: 'penalty', s: 0, ms: 60000, p: 1 })
  })
  it('undo removes the last entry', () => {
    const { s } = run(mk(), k('Alice'), pen('Bob'), { type: 'undo' })
    expect(s.log).toEqual([{ r: 1, t: 'klop', s: 0, ms: 60000 }])
  })
  it('ignored actions add nothing', () => {
    const out = run(mk(), k('Alice'), k('Alice'), k('Alice'), k('Alice'), pen('Bob')).s
    const before = out.log
    expect(run(out, pen('Zed'), pen('Bob'), k('Bob'), { type: 'fold', name: 'Bob' }).s.log).toBe(before)
    const over = run(mk(), pen('Alice'), { type: 'endEarly' }).s
    expect(run(over, pen('Bob'), k('Alice')).s.log).toEqual([{ r: 1, t: 'penalty', s: 0, ms: 60000, p: 1 }])
  })
  it('toUpload sends events', () => {
    const { s } = run(mk(), k('Alice'), pen('Bob'))
    expect(toUpload(s, 'x', 1).events).toEqual(s.log)
    expect(toUpload(mk(), 'x', 1).events).toEqual([])
  })
  it('pre-update game gets no log', () => {
    const old = mk()
    delete (old as unknown as { log?: unknown }).log
    delete (old as unknown as { round?: unknown }).round
    const { s } = run(old, k('Alice'), pen('Bob'), { type: 'nextRound' }, pen('Bob'))
    expect(s.log).toBeUndefined()
    expect('events' in toUpload(s, 'x', 1)).toBe(false)
  })
})

describe('event log clock', () => {
  it('clock moved back before the game start gives ms 0, never negative', () => {
    const s = apply(mk(), { type: 'klop', name: 'Alice' }, T0 - 5000).state
    expect(s.log).toEqual([{ r: 1, t: 'klop', s: 0, ms: 0 }])
  })
})

describe('game duration clock', () => {
  it('clock moved back before the game start gives a duration of 0 when a player wins', () => {
    const s = apply(newGame(['Alice', 'Bob'], 1, T0), { type: 'penalty', name: 'Alice' }, T0 - 5000).state
    expect(s.isOver).toBe(true)
    expect(toUpload(s, 'x', 1).duration_ms).toBe(0)
  })
  it('clock moved back before the game start gives a duration of 0 when ended early', () => {
    const s = apply(mk(), { type: 'endEarly' }, T0 - 5000).state
    expect(toUpload(s, 'x', 1).duration_ms).toBe(0)
  })
})

describe('isFresh', () => {
  it('is true for a new game and again after undoing the only action', () => {
    expect(isFresh(mk())).toBe(true)
    const { s } = run(mk(), pen('Alice'), { type: 'undo' })
    expect(isFresh(s)).toBe(true)
  })
  it('is false after an action, after the first round, and for games without a log', () => {
    expect(isFresh(run(mk(), pen('Alice')).s)).toBe(false)
    expect(isFresh(run(mk(), { type: 'nextRound' }).s)).toBe(false)
    const old = mk()
    delete (old as unknown as { log?: unknown }).log
    expect(isFresh(old)).toBe(false)
  })
})
