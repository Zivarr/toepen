# Speelstijlen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A weekly per-group "Speelstijlen" screen in the PWA, computed by the API from game event logs, announced by an in-app notice on the group page.

**Architecture:** A pure PHP class replays `games.events` into per-player numbers and style tags; a logged-in endpoint serves the snapshot up to the last Friday 14:00 Amsterdam. The PWA fetches it, caches it in the Dexie `kv` table, draws a hand-made SVG scatter plus player cards, and shows a one-line notice on `GroupHome` until the screen is opened.

**Tech Stack:** PHP 8.4 + PDO/MySQL, PHPUnit (Docker); Preact + TypeScript, Dexie, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-04-speelstijlen-design.md`

## Global Constraints

- All UI text in Dutch.
- No new npm or composer dependencies; the scatter plot is plain SVG.
- No horizontal scrolling on the screen (same rule as the Ranglijst).
- Raw event logs never leave the server; only computed numbers.
- No migration. Games without `events` (NULL) are ignored; never backfilled.
- Cut-off: most recent Friday 14:00 Europe/Amsterdam at or before now; compare instants in UTC.
- Style thresholds: min 10 rounds; Wanhoopsklopper klops ≥ 3 and near-out share ≥ 0.5; Aanvaller klops/round ≥ 0.33 and fold rate < 0.45; Gokker klops ≥ 3 and success ≤ 0.35; Scherpschutter klops ≥ 3, klops/round ≤ 0.2, success ≥ 0.8; Voorzichtig fold rate ≥ 0.7; else Allrounder. Near out = score ≥ max − 2.
- Copy: notice "Nieuwe speelstijlen van deze week →"; Ranglijst link "Speelstijlen ›"; screen title "Speelstijlen"; empty state "Nog geen partijen met speelverloop. Vanaf de volgende partij komt hier meer te staan."

## Review Focus

- **Logout or a different account on the same phone:** cached playstyles and seen cut-offs must be wiped by `clearAuth`, so the next user never sees another group's numbers. (Test in Task 4.)
- **Daylight saving:** Friday 14:00 Amsterdam is 13:00Z in winter and 12:00Z in summer; 13:59 local Friday still belongs to last week's cut-off. (Test in Task 1.)
- **Merged players:** games recorded under a player later merged into another must count for the surviving player's name. (Test in Task 2.)
- **A player with no klops / never faced a klop:** ratios are `null`, shown as "–", and the dot is left off the map instead of crashing or plotting at 0. (Tests in Tasks 1 and 5.)
- **Offline first open with no cache, or fetch error:** the screen shows "Geen verbinding. Probeer het later opnieuw." instead of a blank screen; with a cache it shows the cache. GroupHome shows no notice and no error. (Test in Task 6.)

---

### Task 1: Playstyles computation (PHP, pure)

**Files:**
- Create: `api/src/Playstyles.php`
- Modify: `api/src/bootstrap.php` (require it after `Validate.php`)
- Test: `api/tests/PlaystylesTest.php`
- Fixture (already committed with this plan): `api/tests/fixtures/playstyles_games.json` — 6 real games with anonymised names, in `POST /games` upload format.

**Interfaces:**
- Produces:
  - `Playstyles::cutoff(DateTimeImmutable $now): DateTimeImmutable` — UTC instant of the most recent Friday 14:00 Europe/Amsterdam ≤ `$now`.
  - `Playstyles::compute(array $games): array` — `$games` is a list of `['max_penalty_points'=>int, 'winner'=>?string, 'players'=>list<['name'=>string,'is_anita'=>bool]>, 'events'=>list<array>]` (player index = seat). Returns a list of player rows with keys `name, games, wins, anitas, rounds, klops, klops_per_round, klop_rounds, klop_succeeded, klop_success, klops_near_out, reklops, rounds_with_klop, folded_on_klop, fold_rate, avg_penalty, boers, styles` (ratios rounded to 3 decimals, `avg_penalty` to 2, `null` when the denominator is 0; `styles` list<string>, `[]` under 10 rounds), sorted by games desc, wins desc, name asc.

- [ ] **Step 1: Write the failing tests** in `PlaystylesTest extends TestCase` (pure, no HTTP):
  - `test_fixture_reproduces_reference_numbers`: decode the fixture, map to `compute()` input, assert rows (order and values):
    | name | games | wins | anitas | rounds | klops | klops_per_round | klop_succeeded/klop_rounds | klop_success | klops_near_out | reklops | folded_on_klop/rounds_with_klop | fold_rate | avg_penalty | boers | styles |
    |---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
    | Eva | 6 | 1 | 2 | 47 | 11 | 0.234 | 8/11 | 0.727 | 1 | 2 | 20/44 | 0.455 | 1.5 | 2 | Allrounder |
    | Floor | 6 | 1 | 1 | 48 | 8 | 0.167 | 7/8 | 0.875 | 0 | 1 | 23/46 | 0.5 | 1.58 | 2 | Scherpschutter |
    | Gijs | 4 | 2 | 0 | 30 | 12 | 0.4 | 8/12 | 0.667 | 1 | 3 | 11/28 | 0.393 | 1.41 | 0 | Aanvaller |
    | Bram | 4 | 1 | 0 | 31 | 7 | 0.226 | 4/7 | 0.571 | 0 | 1 | 14/29 | 0.483 | 1.64 | 2 | Allrounder |
    | Cas | 4 | 0 | 2 | 31 | 9 | 0.29 | 4/9 | 0.444 | 6 | 1 | 17/30 | 0.567 | 1.5 | 0 | Wanhoopsklopper |
    | Anna | 2 | 1 | 0 | 19 | 3 | 0.158 | 3/3 | 1.0 | 0 | 0 | 14/18 | 0.778 | 1.25 | 0 | Scherpschutter, Voorzichtig |
    | Daan | 2 | 0 | 1 | 14 | 3 | 0.214 | 0/3 | 0.0 | 1 | 0 | 8/13 | 0.615 | 1.43 | 0 | Gokker |
    | Hanna | 2 | 0 | 0 | 16 | 2 | 0.125 | 2/2 | 1.0 | 0 | 1 | 10/15 | 0.667 | 1.29 | 0 | Allrounder |
  - `test_player_without_klops_has_null_ratios`: one game, a player with only penalty events → `klops_per_round` 0.0, `klop_success` null, and with no klop by anyone `fold_rate` null, `styles` [] (under 10 rounds).
  - `test_unknown_event_type_and_bad_seat_are_skipped`: an event `t: 'x'` and one with `s: 99` don't throw and don't count.
  - `test_cutoff_winter_and_summer`: `cutoff(2026-12-04T13:00:00Z)` = `2026-12-04T13:00:00Z`; `cutoff(2026-12-04T12:59:59Z)` = `2026-11-27T13:00:00Z`; `cutoff(2026-12-07T09:00:00Z)` = `2026-12-04T13:00:00Z`; `cutoff(2026-07-10T12:00:00Z)` = `2026-07-10T12:00:00Z`; `cutoff(2026-07-10T11:59:00Z)` = `2026-07-03T12:00:00Z`.

- [ ] **Step 2: Run to verify they fail**
  Run: `docker compose exec -T php api/vendor/bin/phpunit -c api/phpunit.xml --filter PlaystylesTest`
  Expected: FAIL, class `Playstyles` not found.

- [ ] **Step 3: Implement `Playstyles::cutoff` and `Playstyles::compute`** following the spec's Computation section (replay per game with a running score per seat starting at 0; a round's alive set is fixed at the round's first event; penalty and fold add `p`). Thresholds as class constants.

- [ ] **Step 4: Run to verify they pass** (same command). Expected: OK.

- [ ] **Step 5: Commit** — `feat(api): compute playstyles from game event logs`

### Task 2: `GET /groups/{id}/playstyles` endpoint

**Files:**
- Modify: `api/src/Playstyles.php` (add loader), `api/src/Handlers/GroupHandlers.php` (add `playstyles`), `api/src/App.php` (route after `PATCH /groups/{id}`)
- Test: `api/tests/PlaystylesTest.php`

**Interfaces:**
- Consumes: `Playstyles::cutoff`, `Playstyles::compute` (Task 1); `Groups::requireMember($ctx, $id)` (existing: 404 unknown group, 403 non-member, admins pass).
- Produces: `Playstyles::forGroup(PDO $pdo, int $groupId, DateTimeImmutable $now): array` and the route `['GET', '/groups/{id}/playstyles', [GroupHandlers::class, 'playstyles'], 'user']`. Response body:
  `{cutoff: "Y-m-d\TH:i:s\Z", games: int, new_games: int, first_game_at: ?string, last_game_at: ?string, players: list<row>}` — `new_games` counts included games started at or after `cutoff − 7 days` (drives the notice). Dates as UTC ISO with `Z`.
- Membership uses the existing `requireMember` (403 for non-members), not the spec's 404: it matches `PATCH /groups/{id}`; update the spec line.

- [ ] **Step 1: Write the failing HTTP tests.** Add a test helper `insertGame(int $groupId, string $startedAtUtc, array $players, ?array $events, bool $deleted = false): string` that writes `games` + `game_players` (+ `players` via `Groups::createPlayer`) directly with SQL, so `started_at` can be set relative to `$c = Playstyles::cutoff(new DateTimeImmutable('now', UTC))`, which the handler computes the same way:
  - `test_member_gets_playstyles`: one game at `$c − 1 day` → 200, `games` = 1, one row per player, `cutoff` ends with `Z`.
  - `test_non_member_gets_403` and `test_admin_non_member_gets_200`.
  - `test_games_after_cutoff_deleted_or_without_events_are_ignored`: a valid game at `$c − 1 day`, plus one at `$c + 1 second`, a soft-deleted one and one with `events` NULL → `games` = 1.
  - `test_new_games_counts_only_last_week`: games at `cutoff − 8 days` and `cutoff − 1 day` → `games` 2, `new_games` 1.
  - `test_merged_player_counts_under_surviving_name`: game with "Timo", then set `players.merged_into_player_id` of Timo to Tim's id (as `POST /admin/players/merge` does) → a row named "Tim", none named "Timo".
  - `test_unknown_group_404`.
- [ ] **Step 2: Run** `--filter PlaystylesTest` — Expected: FAIL (404 route not found).
- [ ] **Step 3: Implement** `forGroup` (SQL: `games` with `events IS NOT NULL AND deleted_at IS NULL AND started_at < ?`, joined `game_players` by seat → `players`, resolving `merged_into_player_id` with `COALESCE` to the surviving player's name; winner likewise), the handler (`requireMember`, then `forGroup($pdo, $id, new DateTimeImmutable('now', UTC))`), and the route.
- [ ] **Step 4: Run** the whole suite: `docker compose exec -T php api/vendor/bin/phpunit -c api/phpunit.xml` — Expected: OK, no regressions.
- [ ] **Step 5: Commit** — `feat(api): GET /groups/{id}/playstyles`

### Task 3: PWA playstyle logic (pure)

**Files:**
- Create: `pwa/src/stats/playstyles.ts`
- Test: `pwa/tests/unit/playstyles.test.ts`

**Interfaces:**
- Produces:
  - `interface PlayerStyle` (fields exactly as the API row, snake_case like `Game`), `interface PlaystylesResponse` (as Task 2).
  - `topNames(players: PlayerStyle[], field: 'klops_per_round' | 'fold_rate' | 'klop_success', minKlopRounds = 0): string[]` — all names sharing the max non-null value among players with `klop_rounds ≥ minKlopRounds`.
  - `joinNames(names: string[]): string` — `[]`→`'—'`, `['A']`→`'A'`, `['A','B','C']`→`'A, B en C'`.
  - `shouldShowNotice(resp: PlaystylesResponse | null, seenCutoff: string | undefined): boolean` — `resp.games > 0 && resp.new_games > 0 && (seenCutoff === undefined || seenCutoff < resp.cutoff)`.
  - `placeLabels(points: {x: number, y: number, w: number}[], bounds: {left: number, right: number, top: number, bottom: number}, obstacles?: Box[]): {dx: number, dy: number, anchor: 'start' | 'end' | 'middle'}[]` — greedy over spots `[10,4,start] [-10,4,end] [10,-10,start] [-10,-10,end] [10,18,start] [-10,18,end] [0,-12,middle] [0,22,middle]`, label height 12, dot radius 7; first spot inside bounds hitting no placed label/dot/obstacle, else first inside bounds, else the first spot.
  - `formatPct(v: number | null): string` (`null`→`'–'`, `0.393`→`'39%'`), `formatRatio(v: number | null): string` (`0.4`→`'0,40'`).
- [ ] **Step 1: Write failing tests** for each function, including: ties in `topNames` return both names; `minKlopRounds = 3` excludes a player with 2 klop rounds and success 1.0; `shouldShowNotice` false for `null`, for `new_games` 0, for `seen === cutoff`, true for older seen and for undefined; `placeLabels` for two points 1px apart returns non-overlapping boxes; formatters.
- [ ] **Step 2: Run** `cd pwa && npx vitest run tests/unit/playstyles.test.ts` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** same — Expected: PASS.
- [ ] **Step 5: Commit** — `feat(pwa): playstyle helpers`

### Task 4: API client + cache

**Files:**
- Modify: `pwa/src/api/endpoints.ts`, `pwa/src/storage/repo.ts`
- Test: `pwa/tests/unit/repo.test.ts`

**Interfaces:**
- Consumes: `PlaystylesResponse` (Task 3), `request` (existing), `kvGet`/`kvSet` (existing, private in repo.ts).
- Produces:
  - `fetchPlaystyles(groupId: number): Promise<PlaystylesResponse>` in endpoints.ts (`GET /groups/${groupId}/playstyles`).
  - In repo.ts: `getCachedPlaystyles(key: GroupKey): Promise<PlaystylesResponse | undefined>`, `cachePlaystyles(key: GroupKey, r: PlaystylesResponse): Promise<void>` (kv key `playstyles:<groupKey>`), `getPlaystylesSeen(key: GroupKey): Promise<string | undefined>`, `setPlaystylesSeen(key: GroupKey, cutoff: string): Promise<void>` (kv key `playstylesSeen:<groupKey>`).
  - `clearAuth` also deletes every kv key starting with `playstyles` (`db.kv.where('key').startsWith('playstyles').delete()`).
- [ ] **Step 1: Failing tests** in repo.test.ts: cache round-trip; seen round-trip; `clearAuth()` removes both kinds of key and keeps unrelated kv keys (e.g. `currentGame`).
- [ ] **Step 2: Run** `npx vitest run tests/unit/repo.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** — `feat(pwa): fetch and cache playstyles`

### Task 5: Speelstijlen screen

**Files:**
- Create: `pwa/src/components/PlaystyleMap.tsx`, `pwa/src/screens/Playstyles.tsx`
- Modify: `pwa/src/router.ts` (`n === 3 && c === 'speelstijlen'` → `{ name: 'playstyles', params: { key: b } }`), `pwa/src/app.tsx` (TITLES `playstyles: 'Speelstijlen'`, render branch), `pwa/src/styles.css`
- Test: `pwa/tests/unit/router.test.ts`

**Interfaces:**
- Consumes: Tasks 3 and 4; `getGroup(key)` (existing) to tell server from local groups.
- Produces: `<Playstyles groupKey={string} />`; `<PlaystyleMap players={PlayerStyle[]} />`.
- Behaviour:
  - Local or unknown group → the same "not found" fallback other screens use.
  - On open: show cached response at once if any; fetch; on success cache it, render it, and `setPlaystylesSeen(key, resp.cutoff)`. On failure with no cache: "Geen verbinding. Probeer het later opnieuw."
  - Header: "Speelstijlen"; subline "<games> partijen sinds <d MMMM> · bijgewerkt tot vrijdag <d MMMM> 14:00" (use existing date formatting in `util/`).
  - Summary: "<joinNames(topNames(…,'klops_per_round'))> klopt het vaakst, <… 'fold_rate'> past het vaakst, en de klops van <… 'klop_success', 3> slagen het best."
  - Map: SVG in a card, width from the container (ResizeObserver), height `clamp(280, 0.6·w, 420)`; x 0..max(0.5, 1.15·max) per round, y 0–100%; dashed average lines; corner labels "voorzichtig" (top-left), "klopt veel, haakt snel af" (top-right), "taai, wacht af" (bottom-left), "aanvallend" (bottom-right); dots for players with non-null `klops_per_round` and `fold_rate`; labels placed with `placeLabels` (corner labels as obstacles); `role="img"` + Dutch `aria-label`.
  - Cards: name, style tags (`styles.length === 0` → "Te weinig data"), four numbers (Klops per ronde, Klop slaagt, Past bij klop, Gewonnen "x van y"); tap toggles extra rows (Anita's, Rondes, Klops, Klops op 8+, Terugklops, Gem. strafpunten, Boeren).
  - `<details>` "Hoe lees je dit?" with the definitions and style rules from the spec, plus "Met weinig partijen kan één goede of slechte dag het beeld nog flink veranderen."
  - `games === 0` → empty-state copy.
- [ ] **Step 1: Failing test** in router.test.ts: `parseRoute('#/g/server:5/speelstijlen')` → `{ name: 'playstyles', params: { key: 'server:5' } }`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/router.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** router, app branch, components, CSS.
- [ ] **Step 4: Verify** `npm test` passes and `npm run build` succeeds; open `npm run dev` at 390px width against the Docker API with seeded games: no horizontal scroll, labels don't overlap, a player with null ratios shows "–" and no dot.
- [ ] **Step 5: Commit** — `feat(pwa): Speelstijlen screen`

### Task 6: Notice on the group page + Ranglijst link

**Files:**
- Modify: `pwa/src/screens/GroupHome.tsx`, `pwa/src/screens/Leaderboard.tsx`, `pwa/src/styles.css`
- Test: covered by `shouldShowNotice` (Task 3); add a Playwright check only if cheap (see spec).

**Interfaces:**
- Consumes: `fetchPlaystyles`, `cachePlaystyles`, `getPlaystylesSeen` (Task 4); `shouldShowNotice` (Task 3).
- Behaviour:
  - GroupHome, server groups only: after the page loads, fetch playstyles in the background (catch and ignore every error), cache the result, and if `shouldShowNotice(resp, seen)` render `<a class="notice-banner" href="#/g/<key>/speelstijlen">Nieuwe speelstijlen van deze week →</a>` directly under the `<h1>`.
  - Leaderboard, server groups only: `<p><a href="#/g/<key>/speelstijlen">Speelstijlen ›</a></p>` after the Speeltijd card.
- [ ] **Step 1: Implement** both.
- [ ] **Step 2: Verify** manually against the Docker API: notice shows for a group with a game in the last week before the cut-off, disappears after opening the screen and returning; offline (DevTools) shows no notice and no error; local group shows neither notice nor Ranglijst link. `npm test` and `npm run e2e` pass.
- [ ] **Step 3: Commit** — `feat(pwa): notice and Ranglijst link for Speelstijlen`

### Task 7: Docs

**Files:**
- Modify: `CLAUDE.md` (a short "Speelstijlen" section: endpoint, cut-off rule, kv keys, notice rule), `docs/superpowers/specs/2026-12-04-speelstijlen-design.md` (403 instead of 404; `new_games` field)
- [ ] **Step 1: Edit** both.
- [ ] **Step 2: Commit** — `docs: Speelstijlen in CLAUDE.md and spec`
