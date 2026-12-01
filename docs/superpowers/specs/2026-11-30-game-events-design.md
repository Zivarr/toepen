# Per-game event log — design

Date: 2026-11-30. Approved by the user in conversation (approach A).

## Why
Final totals can't show how people play (does a klop work, who passes after a klop, comebacks). Start collecting the order of actions now so there is data to analyse later — by the user or Claude, outside the app.

## Goals
- Every game started after this update carries an ordered log of what happened, stored on the server.

## Non-goals / anti-goals
- No analysis screen; no backfill; Android unchanged.
- Phones never download logs (`GET /groups` unchanged) — the sync payload must not grow with every game.
- A bad log must never make a game fail to upload.

## Approaches
- **A (chosen): one JSON list per game**, column `games.events`. Least code; players referenced by seat, so player merges/renames don't break it.
- B: table `game_events` with one row per event — easier SQL, but more code, bulk inserts, delete cleanup, and admin player merge would have to update it. Rejected.

## Design
**Entry shape:** `{ r: round (1-based), t: 'klop'|'penalty'|'fold'|'boer', s: seat (0-based index into players), ms: ms since game start, p?: points added }`. `p` only on penalty and fold: the actual score change (after capping at the max). No entries for rounds, knockouts, end — derivable / already on the game.

**Engine (PWA):** `GameState.log?: LogEntry[]` and `GameState.round?: number`; `newGame` sets `log: []`, `round: 1`. `nextRound` increments `round`. Every applied klop/penalty/fold/boer appends one entry; ignored actions append nothing. Undo restores the log (snapshot carries it). A state without `log` (game started before the update) never gets one: `toUpload` omits `events`. `toUpload` sends `events` when `log` exists (also an empty list).

**API:** migration `008_game_events.sql`: `games.events JSON NULL`. `Validate::gameUpload` returns `events: ?array`: absent/null → null; otherwise a list of ≤ 5000 entries, each with int `r` ≥ 1, `t` in the four types, int `s` in `0..players-1`, int `ms` ≥ 0, optional int `p` ≥ 0; unknown keys dropped. Any violation → `events = null` and an `error_log` line with the game id; the game itself is still accepted. `insertGame` stores it (sync-request approval goes through the same path, so logs survive approval). `GET /groups` does not return it. `GET /admin/export` returns it decoded per game.

**Size:** ~100–200 entries, ~5–10 KB per game.

## Left to the builder
Exact type names, test layout, error_log wording.
