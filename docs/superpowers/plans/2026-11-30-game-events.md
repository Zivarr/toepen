# Per-Game Event Log Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every game started after this update uploads an ordered log of its klop/penalty/fold/boer actions, stored server-side in `games.events` and never sent back to phones.

**Architecture:** The engine appends a `LogEntry` per applied action (undo restores the log via the snapshot); `toUpload` sends it as `events`. The API validates it leniently (bad log → stored as NULL, game still accepted), stores it as JSON, exposes it only in `GET /admin/export`.

**Tech Stack:** Preact + TypeScript + Vitest (`pwa/`); PHP 8.4 + MySQL 8.4 + PHPUnit in Docker (`api/`).

**Spec:** `docs/superpowers/specs/2026-11-30-game-events-design.md`

## Global Constraints

- Entry shape exactly `{ r, t, s, ms, p? }`: `r` round (1-based), `t` ∈ `klop|penalty|fold|boer`, `s` seat (0-based index into `players`), `ms` ms since game start, `p` only on penalty and fold = actual score change after capping.
- Max 5000 entries. Invalid log → `events = NULL` + `error_log` line with the game id; the game is still accepted (201).
- `GET /groups` must not contain `events`. `GET /admin/export` returns it decoded.
- Games started before the update (state without `log`) never send `events`.
- Migration `api/migrations/008_game_events.sql`, run by hand before uploading `api/`; DEPLOY.md bullet like 007.
- Typecheck with `npx tsc -p tsconfig.app.json --noEmit` (root tsconfig checks nothing).

## Review Focus

- Undo after a klop/penalty removes exactly that entry; undo after `nextRound` is impossible (history cleared) so the round counter can't drift — Task 2 test.
- Ignored actions (eliminated/unknown player, game over) add no entry — Task 2 test.
- A log with a seat ≥ player count, an unknown type, or a non-list is dropped but the game is still saved — Task 1 test.
- Sync-request approval keeps the log — Task 1 test.
- An outbox/local game uploaded with `events` still renders on the phone (Game type ignores the extra field) — covered by type: `events` lives on `GameUpload`, not `Game`.

---

### Task 1: API — validate, store and export `events`

**Files:**
- Create: `api/migrations/008_game_events.sql` (`ALTER TABLE games ADD COLUMN events JSON NULL;`)
- Modify: `api/src/Validate.php` (new `events` helper; `gameUpload` return shape + docblock), `api/src/Repo/Groups.php` (`insertGame` INSERT), `api/src/Handlers/AdminHandlers.php` (`export`: decode `events`), `DEPLOY.md`
- Test: `api/tests/GamesTest.php`, `api/tests/SyncApproveTest.php`, `api/tests/AdminTest.php`

**Interfaces:**
- Produces: `Validate::gameUpload()` result gains `'events' => ?array` (list of `['r'=>int,'t'=>string,'s'=>int,'ms'=>int]` plus `'p'=>int` when given). Private `Validate::events(mixed $raw, int $playerCount, string $gameId): ?array`.
- POST /games and sync-request game objects accept optional `events`.

- [ ] **Step 1: Write failing tests**
  - `GamesTest`: helper `storedEvents(string $id): ?array` = `json_decode` of `SELECT events FROM games WHERE id = ?` (null when NULL).
    - `test_events_are_stored`: upload with `events => [['r'=>1,'t'=>'klop','s'=>0,'ms'=>1200], ['r'=>1,'t'=>'penalty','s'=>1,'ms'=>5000,'p'=>2]]` → 201; stored list equals the input.
    - `test_missing_events_store_null`: plain upload → `storedEvents` null.
    - `test_invalid_events_are_dropped_but_game_saved` (data provider): seat 2 in a 2-player game; type `'pas'`; `r` 0; `ms` -1; `p` `'2'`; events not a list (`['a'=>1]`); 5001 entries → each 201 and `storedEvents` null.
    - `test_unknown_keys_in_events_are_dropped`: entry with extra `'x'=>1` → stored entry has no `x`.
    - `test_groups_response_has_no_events`: after an upload with events, `GET /groups` game has no `events` key.
  - `SyncApproveTest`: `test_approve_keeps_event_log`: request whose game carries `events` (one klop entry), approve `mode=new` → `games.events` decoded equals it.
  - `AdminTest`: `test_export_includes_decoded_events`: upload with one entry → export's game has `events` as an array (not a string) equal to it.
  - PHP CLI `error_log` goes to stderr; if it clutters PHPUnit output, set `ini_set('error_log', '/dev/null')` in the provider test only — do not silence it in app code.
- [ ] **Step 2: Run** `docker compose exec -T php api/vendor/bin/phpunit -c api/phpunit.xml --filter "GamesTest|SyncApproveTest|AdminTest"` — expected FAIL (no column / null).
- [ ] **Step 3: Implement** migration; `Validate::events` (absent or `null` → null without logging; any violation → `error_log("toepen: dropped invalid event log for game $gameId: <reason>")` and null; keep only `r,t,s,ms,p` keys, `p` only when present); `gameUpload` adds `'events' => self::events($g['events'] ?? null, $count, $id)`; `insertGame` adds `events` column with `$game['events'] === null ? null : json_encode($game['events'], JSON_THROW_ON_ERROR)` (`$game['events'] ?? null` for safety with old pending sync payloads); `export` decodes each game's `events` (`null` stays null); DEPLOY.md bullet `Voer \`api/migrations/008_game_events.sql\` eenmalig uit vóór het uploaden van deze versie (spelverloop per spel).`
- [ ] **Step 4: Run** the full suite `docker compose exec -T php api/vendor/bin/phpunit -c api/phpunit.xml` — expected all PASS.
- [ ] **Step 5: Commit** `feat(api): store a per-game event log`.

### Task 2: Engine — build the log and upload it

**Files:**
- Modify: `pwa/src/game/engine.ts`, `pwa/src/types.ts`
- Test: `pwa/tests/unit/engine.test.ts`

**Interfaces:**
- Produces: in `types.ts` `export interface LogEntry { r: number; t: 'klop' | 'penalty' | 'fold' | 'boer'; s: number; ms: number; p?: number }` and `GameUpload` gains `events?: LogEntry[]` (not on `Game`). In `engine.ts` `GameState.log?: LogEntry[]`, `GameState.round?: number`; `Snapshot.log?: LogEntry[]`.

- [ ] **Step 1: Write failing tests** in `describe('event log')` (players Alice/Bob/Charlie, max 5, `apply` with `now = T0 + 60000` via `run`):
  - `logs actions with round, seat and time`: klop Bob, penalty Alice, nextRound, fold Charlie, boer Alice → `s.log` equals `[{r:1,t:'klop',s:1,ms:60000}, {r:1,t:'penalty',s:0,ms:60000,p:2}, {r:2,t:'fold',s:2,ms:60000,p:0}, {r:2,t:'boer',s:0,ms:60000}]`.
  - `p is the capped score change`: Alice at 4 (max 5), klop ×2, penalty Alice → last entry `p` 1.
  - `undo removes the last entry`: klop Alice, penalty Bob, undo → `log` has only the klop.
  - `ignored actions add nothing`: penalty for unknown `'Zed'`, and for an eliminated player, and any action after `endEarly` → `log` unchanged.
  - `toUpload sends events`: new game with two actions → `toUpload(...).events` equals `s.log`; new game with no actions → `events` `[]`.
  - `pre-update game gets no log`: `delete old.log; delete old.round`, apply klop + penalty → `s.log` undefined and `toUpload(...)` has no `events` key (`'events' in u` false).
  - Existing `toUpload maps seats…` test uses `toEqual` on `players` only — unaffected; leave it.
- [ ] **Step 2: Run** `npx vitest run tests/unit/engine.test.ts` (from `pwa/`) — expected FAIL.
- [ ] **Step 3: Implement**
  - `newGame`: `log: []`, `round: 1`.
  - Helper `logged(s: GameState, e: Omit<LogEntry, 'r' | 'ms'>, now: number): LogEntry[] | undefined` — returns `undefined` when `s.log` is undefined, else `[...s.log, { r: s.round ?? 1, ms: now - s.startedAt, ...e }]`. Seat = `s.players.indexOf(name)`.
  - klop / penalty / fold / boer: set `log` on the new state; penalty/fold `p = score - cur`. Every pushed snapshot includes `log: s.log`.
  - `nextRound`: `round: (s.round ?? 1) + 1` only when `s.round !== undefined`.
  - `toUpload`: spread `...(s.log ? { events: s.log } : {})`.
- [ ] **Step 4: Run** `npx vitest run` and `npx tsc -p tsconfig.app.json --noEmit` — expected all PASS, clean.
- [ ] **Step 5: Commit** `feat(pwa): record a per-game event log`.
