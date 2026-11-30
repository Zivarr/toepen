# Klop Counter + Mattenklopper Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Count per player how often they knock (klop) and show it as "Geklopt" on the Ranglijst and as the season title 🧹 Mattenklopper.

**Architecture:** Mirror `fold_count` through every layer: engine state `klops` → `toUpload` `klop_count` → `Validate.php` → `game_players.klop_count` → `GET /groups` → `stats.ts` `klops` → Ranglijst / `seasons.ts` title. The Klop button opens a "Wie klopt?" name picker; a klop becomes undoable.

**Tech Stack:** Preact + TypeScript + Vitest (`pwa/`), PHP 8.4 + MySQL 8.4 + PHPUnit in Docker (`api/`).

**Spec:** `docs/superpowers/specs/2026-11-30-klop-count-design.md`

## Global Constraints

- All UI text Dutch. Exact strings: dialog title `Wie klopt?`, cancel `Annuleren`, stat label `Geklopt`, title row `🧹 Mattenklopper`.
- New upload field `klop_count` is optional; missing = 0 everywhere (resumed pre-update games, outbox, sync requests, IndexedDB caches, old undo snapshots). No backfill.
- Migration is `api/migrations/007_klop_count.sql`, run by hand before uploading `api/`; add a DEPLOY.md bullet in the style of the 005/006 bullets.
- Android (`ToepScoreTracker/`) is not touched.

## Review Focus

- Klop tapped for an eliminated or unknown name (stale dialog after a knockout): ignored, no state change — test in Task 2.
- Resuming a game saved before this update (no `klops`, snapshots without `roundPoints`/`klops`): klop counts from 0, upload sends 0s, undo of an old snapshot keeps current round points — test in Task 2.
- Undo right after a klop: round points and that player's klop count both go back — test in Task 2.
- Server game rows without the field (old API response cached on the phone): stats count 0, no NaN — test in Task 3.
- Klop after the game is over: ignored (existing `isOver` guard) — test in Task 2.

---

### Task 1: API — store and return `klop_count`

**Files:**
- Create: `api/migrations/007_klop_count.sql`
- Modify: `api/src/Validate.php` (player loop ~line 86 and the docblock at line 16), `api/src/Repo/Groups.php` (SELECT ~175, row map ~185, INSERT ~244–252), `DEPLOY.md` (after line 44)
- Test: `api/tests/GamesTest.php`, `api/tests/GroupsTest.php:78`

**Interfaces:**
- Produces: each player in `GET /groups` games has `'klop_count' => int` (after `fold_count`); `POST /games` accepts optional `klop_count`.

- [ ] **Step 1: Write failing tests** in `GamesTest.php`, modelled on `test_fold_count_round_trips` / `test_missing_fold_count_defaults_zero`:
  - `test_klop_count_round_trips`: Tim `klop_count` 4, Ravi 0 → read back `4` and `0`.
  - `test_missing_klop_count_defaults_zero`: no field → every player `0`.
  - Two new cases in the invalid-payload provider next to `'negative folds'`: `'negative klops'` (`klop_count => -1`) and `'klops not int'` (`klop_count => '2'`) → 422.
  - Update `GroupsTest.php:78` expected array to end with `'fold_count' => 0, 'klop_count' => 0`.
- [ ] **Step 2: Run** `docker compose exec -T php api/vendor/bin/phpunit -c api/phpunit.xml --filter "GamesTest|GroupsTest"` — expected FAIL (unknown column / missing key).
- [ ] **Step 3: Implement**
  - Migration: `ALTER TABLE game_players ADD COLUMN klop_count INT NOT NULL DEFAULT 0 AFTER fold_count;`. `api/tests/TestCase.php` loads every `migrations/*.sql`, so tests pick it up automatically.
  - `Validate.php`: `$klop = $p['klop_count'] ?? 0;` must be int ≥ 0, else `self::fail('ongeldig aantal keer geklopt')`; add `'klop_count' => $klop` to `$players[]` and to the docblock shape.
  - `Groups.php`: add `gp.klop_count` to the SELECT, `'klop_count' => (int)$r['klop_count']` after `fold_count` in the map, and the column + value `(int)($p['klop_count'] ?? 0)` in the INSERT.
  - `DEPLOY.md`: bullet `Voer \`api/migrations/007_klop_count.sql\` eenmalig uit vóór het uploaden van deze versie (het aantal keer geklopt per speler).`
- [ ] **Step 4: Run** the full suite `docker compose exec -T php api/vendor/bin/phpunit -c api/phpunit.xml` — expected all PASS.
- [ ] **Step 5: Commit** `feat(api): store klop_count per player`.

### Task 2: Engine — klop per player, undoable, uploaded

**Files:**
- Modify: `pwa/src/game/engine.ts`, `pwa/src/types.ts` (`GamePlayer`)
- Test: `pwa/tests/unit/engine.test.ts`

**Interfaces:**
- Produces:
  - `Action` member becomes `{ type: 'klop'; name: string }`.
  - `GameState.klops: Record<string, number>` (initialised to 0 per player in `newGame`; may be absent on persisted pre-update states).
  - `Snapshot` gains `klops: Record<string, number>` and `roundPoints: number` (both may be absent on old persisted snapshots).
  - `GamePlayer.klop_count?: number` in `types.ts` (optional: server/cached rows may lack it). `toUpload` always sets it: `s.klops?.[name] ?? 0`.

- [ ] **Step 1: Update existing tests** — every `{ type: 'klop' }` in `engine.test.ts` gets a `name` of a player who is still in at that point (e.g. `'Alice'`, or `'A'` in the A/B tests). Update the expected `toUpload` players at ~line 211 to include `klop_count: 0`.
- [ ] **Step 2: Write failing tests** in a new `describe('klop count')`:
  - `klop raises round points and counts per player`: klop Alice, klop Alice, klop Bob → `roundPoints` 4, `klops` `{ Alice: 2, Bob: 1, Charlie: 0 }`.
  - `undo of a klop restores round points and count`: klop Alice, undo → `roundPoints` 1, `klops.Alice` 0.
  - `undo of a penalty after a klop keeps the klop`: klop Alice, pen Bob, undo → `roundPoints` 2, `klops.Alice` 1, `scores.Bob` 0.
  - `klop by an eliminated or unknown player is ignored`: knock out Bob, then klop Bob and klop `'Zed'` → state `toBe` the state before (same reference), `roundPoints` unchanged.
  - `klop after game over is ignored`.
  - `toUpload sends klop_count`: klop Bob → players' `klop_count` `[0, 1, 0]`.
  - `pre-update state without klops`: `delete old.klops`, klop Alice → `klops.Alice` 1, upload `[1, 0, 0]`; then undo → `klops.Alice ?? 0` is 0.
  - `undo of an old snapshot without roundPoints/klops keeps current round points`: build a state whose `history` holds `{ scores, boer, folds, anita }` only, with `roundPoints` 3; undo → `roundPoints` 3, no throw.
- [ ] **Step 3: Run** `npx vitest run tests/unit/engine.test.ts` (from `pwa/`) — expected FAIL (and `tsc` errors on the action type).
- [ ] **Step 4: Implement** in `engine.ts`:
  - `klop` case: same guard as penalty/fold/boer (`!Object.hasOwn(s.scores, a.name) || isEliminated(s, a.name)` → ignore). Push a snapshot, then `roundPoints + 1` and `klops[a.name] + 1` (start from `s.klops ?? {}`). No events.
  - Every snapshot pushed (klop and penalty/fold/boer) includes `roundPoints: s.roundPoints` and `klops: s.klops ?? {}`.
  - `undo`'s `{ ...s, ...prev }` already restores the new fields and keeps current ones when an old snapshot lacks them — verify via the test, don't special-case.
  - `toUpload`: `klop_count: s.klops?.[name] ?? 0`.
- [ ] **Step 5: Run** `npx vitest run` — expected all PASS. `npx tsc --noEmit -p .` is expected to report exactly one error, in `src/screens/Game.tsx` on `{ type: 'klop' }` (missing `name`); Task 4 fixes it.
- [ ] **Step 6: Commit** `feat(pwa): count klops per player in the game engine`.

### Task 3: Stats, Ranglijst and Mattenklopper title

**Files:**
- Modify: `pwa/src/stats/stats.ts`, `pwa/src/stats/seasons.ts`, `pwa/src/components/SeasonTitles.tsx:58-62`, `pwa/src/screens/Leaderboard.tsx` (`STATS` ~line 15, `third()` ~line 65, expanded row ~line 146)
- Test: `pwa/tests/unit/stats.test.ts`, `pwa/tests/unit/seasons.test.ts`

**Interfaces:**
- Consumes: `GamePlayer.klop_count?: number` (Task 2).
- Produces: `PlayerStats.klops: number`; `RankStat` includes `'klops'`; `SeasonTitles.mattenklopper: Title | null`.

- [ ] **Step 1: Write failing tests**
  - `stats.test.ts`: `klops are summed per player` (two games, A 2+1, B 0 → `klops` 3 / 0); `missing klop_count counts as 0` (a player object without the field → `klops` 0, not NaN).
  - `seasons.test.ts`: extend the `P` helper with `klops?: number` → `klop_count`; extend `'anita, boer, paskoning are most counts and shared on ties'` (rename to include mattenklopper) with klops A 3, B 1 → `t.mattenklopper` `{ names: ['A'], count: 3 }`; the "all zero" case expects `t.mattenklopper` `toBeNull()`. If stats has a ranking sort test per `RankStat`, add `'klops'` the same way as `'folds'`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/stats.test.ts tests/unit/seasons.test.ts` — expected FAIL.
- [ ] **Step 3: Implement**
  - `stats.ts`: `klops` in `PlayerStats` and `Acc`, `a.klops += p.klop_count ?? 0`, output it; add `'klops'` to `RankStat` and to whatever ranks by stat (mirror `'folds'`).
  - `seasons.ts`: `mattenklopper: top(stats, (p) => p.klops)` and the interface field.
  - `SeasonTitles.tsx`: row `['🧹 Mattenklopper', titles.mattenklopper]` after Paskoning.
  - `Leaderboard.tsx`: `{ stat: 'klops', label: 'Geklopt' }` after Gepast; `case 'klops': return String(r.klops)`; `<span>Geklopt: {r.klops}</span>` after Gepast in the expanded row.
- [ ] **Step 4: Run** `npx vitest run` — expected PASS.
- [ ] **Step 5: Commit** `feat(pwa): Geklopt on the Ranglijst and Mattenklopper title`.

### Task 4: Game screen — "Wie klopt?" picker

**Files:**
- Modify: `pwa/src/screens/Game.tsx`, `pwa/src/styles.css` (only if the picker needs layout)

**Interfaces:**
- Consumes: `Action` `{ type: 'klop'; name: string }` (Task 2), `Dialog` from `components/Dialog.tsx` (`title`, `onClose`, children), `Button`.

- [ ] **Step 1: Implement**
  - State `const [klopOpen, setKlopOpen] = useState(false)`; the existing Klop button (label unchanged: `Klop! (Punten: {state.roundPoints})`) calls `setKlopOpen(true)`.
  - When open render `<Dialog title="Wie klopt?" onClose={() => setKlopOpen(false)}>` with one `Button` per player where `!isEliminated(state, name)`, each closing the dialog and dispatching `{ type: 'klop', name }`, plus a `Annuleren` button (variant secondary) that only closes. Buttons stacked full-width (reuse an existing stack/list class; add CSS only if needed), comfortable tap size on a phone.
- [ ] **Step 2: Verify** from `pwa/`: `npx tsc --noEmit -p .` clean, `npx vitest run` all PASS, `npm run build` OK. The e2e helper only checks the Klop button is visible, so `npm run e2e` should still pass; run it if Docker/API for e2e is available, otherwise say it wasn't run. No new e2e test (user tests UI live).
- [ ] **Step 3: Commit** `feat(pwa): pick who knocks when tapping Klop`.
