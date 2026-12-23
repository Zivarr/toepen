# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

**Toepen score tracker.** Tracks scores in the Dutch card game Toepen: players collect penalty points, and the last player standing wins. The repo has three parts:

| Part | Path | Status |
|---|---|---|
| **PWA** (Preact + TypeScript) | `pwa/` | Active product. New features go here. |
| **API** (plain PHP 8.4 + MySQL 8.4) | `api/` | Active. Backend for the PWA: accounts, shared groups, games, seasons. |
| **Android app** (Kotlin, Room) | `ToepScoreTracker/` | Abandoned. Don't change it unless explicitly asked. |

Design specs and implementation plans live in `docs/superpowers/specs/` and `docs/superpowers/plans/`. Deployment (netcup/Plesk, manual upload) is described in Dutch in `DEPLOY.md`.

**All UI text is in Dutch.**

## Build & Test Commands

### PWA (run from `pwa/`)

```bash
npm run dev       # Vite dev server
npm run build     # tsc -b && vite build
npm test          # Vitest unit tests (pwa/tests/unit)
npm run e2e       # Playwright e2e (WebKit / iPhone 14), builds and previews on :4173
```

### API (Docker, run from repo root)

```bash
docker compose up -d                                                   # API on http://localhost:8080/api/
docker compose exec -T php composer install --working-dir=api          # install PHPUnit
docker compose exec -T php api/vendor/bin/phpunit -c api/phpunit.xml   # all tests
docker compose exec -T php api/vendor/bin/phpunit -c api/phpunit.xml --filter SeasonsTest
```

If `docker` isn't found in Git Bash, add Docker Desktop's `resources/bin` folder to `PATH`.

### Deploy package

```bash
node scripts/make-upload.mjs   # builds upload/ (PWA files + api/), see DEPLOY.md
```

### Android (run from `ToepScoreTracker/`)

```bash
./gradlew assembleDebug / assembleRelease / test / connectedAndroidTest
./gradlew testDebugUnitTest --tests "com.example.toepscoretracker.GameViewModelTest"
```

## PWA architecture (`pwa/src/`)

- **`game/engine.ts`** contains the game rules, ported from Android's `GameViewModel`. Round points start at 1. Klop adds 1. A penalty gives the round's points; a fold gives round points − 1. Boer means −1 score (it can go below 0) and +1 boer count. Each action pushes an undo snapshot, and the player reaching the max penalty is eliminated. The in-progress game is persisted after every action. `toUpload()` builds the API payload.
- **`game/tally.ts`** handles the tally-mark display. The "P" is the last mark, one point below the limit.
- **`storage/`** uses Dexie (IndexedDB) to cache groups, players and games. `sync/` holds the outbox for offline uploads, group refresh (`GET /groups` with ETag), sync requests and triggers.
- **`stats/stats.ts`** computes the Ranglijst on the phone from cached games. **`stats/seasons.ts`** assigns games to seasons and computes season titles.
- **`screens/`** contains one component per screen; `router.ts` does hash-based routing. Admin screens live in `screens/admin/`.
- **Updates** install themselves by reloading the page. `util/updateHold.ts` holds that back during a game, on a fresh summary, over unsaved input and while a `Dialog` is open. A new screen with input that must survive calls `useHoldUpdates(dirty)`.
- **Groups** start local-only. A sync request, once the admin approves it, turns a group into a server group or merges it into one. The old local key keeps resolving to the server key (`resolveGroupKey`). Only accounts created by the admin can log in (invite/reset links, no self-registration).

## API architecture (`api/`)

- `index.php` → `src/App.php` (route table: method, pattern, handler, auth level `none`/`user`/`admin`) → `src/Handlers/*` → `src/Repo/*` (PDO).
- `src/Validate.php` validates uploaded games. Error messages are Dutch, returned as HTTP 422.
- `Groups::toApi` builds the `GET /groups` body. Its ETag covers the whole body, so anything added there (such as seasons) invalidates client caches.
- **Migrations** (`api/migrations/NNN_*.sql`) are run **by hand in phpMyAdmin before uploading code**. Add a bullet for every new migration to DEPLOY.md.

## Per-player game stats (Anita, folds, boers)

These all follow the same path: engine state → `toUpload` → `Validate.php` → `game_players` column → `GET /groups` → `stats.ts` → UI.

- **Boer:** `boer_count`.
- **Anita** (migration 004, `is_anita`): the first player knocked out in a game. It's part of the undo snapshot. At most one player per game has it, and that player's `final_score` must equal the max. The in-game message is "<naam> heeft verloren en is de Anita!". Results show an "Anita" tag, and the Ranglijst counts "Anita's".
- **Fold count** (migration 005, `fold_count`): every "Pas" press counts, even in a 1-point round where the fold adds 0 points. It's shown as "Gepast".
- **Backward compatibility rule:** new upload fields are optional and default to 0/false. Missing values count as 0 everywhere: resumed pre-update games, queued outbox games, pending sync requests and IndexedDB caches. Old games are never backfilled.

## Seasons (migration 006)

- **Storage:** the server stores only season **start dates** per group (table `seasons`). The phone computes everything else. Season 1 is implicit: it covers all history before the first row, and its custom name is `game_groups.first_season_name`. A season ends when the next one starts, and the last one is still running.
- **Membership:** a game belongs to season k when `starts_at(k) ≤ started_at < starts_at(k+1)`. Compare instants, never local date strings. Server times are UTC.
- **Numbering** is positional. A season without a name displays as "Seizoen <n>", and deleting a season renumbers the later ones. Local (unapproved) groups have no seasons, so all their games are in season 1.
- **Admin endpoints:** `POST /admin/groups/{id}/seasons`, `PATCH /admin/groups/{id}/first-season`, `PATCH|DELETE /admin/seasons/{id}`. A start date can't be in the future and must stay between its neighbouring seasons. On a group merge, the target keeps its seasons.
- **Titles** (computed, never stored, so they always agree with the Ranglijst):
  - **Kampioen:** most wins. A tie goes to the higher win percentage; if still tied, the players share the title.
  - **Anita, Boer, Paskoning:** most Anita's, boers or folds. Ties share the title, and a title with a maximum of 0 is hidden.
- **UI:**
  - **Group page** (`GroupHome.tsx` + `SeasonTitles.tsx`): a gold Kampioen banner with confetti (none while the season is running, none with `prefers-reduced-motion`), plus Anita/Boer/Paskoning rows and a link to "Vorige seizoenen" (`PastSeasons.tsx`).
  - **Ranglijst:** a season picker, a short fixed table whose third column is chosen with stat buttons, and tap-to-unfold rows for the other stats. It must never need horizontal scrolling.
  - **Admin:** a "Seizoenen" dialog in `AdminGroups.tsx`.

## Speelstijlen (event logs, migration 008)

- **Endpoint:** `GET /groups/{id}/playstyles` (members and admins; 403 otherwise). `Playstyles::forGroup` replays `games.events` into per-player numbers and style tags; the raw logs never leave the server. Games without `events` are ignored.
- **Weekly snapshot:** only games started before the most recent Friday 14:00 Europe/Amsterdam (`Playstyles::cutoff`, compared as UTC instants). `new_games` counts the week before the cut-off.
- **Styles** need ≥ 10 rounds; thresholds are constants in `api/src/Playstyles.php`. The "Hoe lees je dit?" text in `screens/Playstyles.tsx` repeats them: change both together.
- **PWA:** screen `#/g/<key>/speelstijlen` (server groups only). Cached per group in the Dexie `kv` table under `playstyles:<groupKey>`; the last opened cut-off under `playstylesSeen:<groupKey>`. `clearAuth` wipes both.
- **Notice:** `GroupHome` fetches in the background and shows "Nieuwe speelstijlen van deze week →" while `shouldShowNotice` holds (games and new games, cut-off newer than the seen one). The only other entry point is "Speelstijlen ›" at the bottom of the Ranglijst.
- **Tests:** `api/tests/fixtures/playstyles_games.json` holds six real games with anonymised names. The e2e seed loads it with `TOEPEN_E2E_PLAYSTYLES=1` (`seed({ playstyles: true })`).

## Android app (legacy, `ToepScoreTracker/`)

- **Architecture:** MVVM + Repository with Room: Activities → ViewModels (StateFlow/SharedFlow) → `GameRepository` → DAOs → `AppDatabase`.
- **Profiles:** two independent profiles, "Work" and "KVW", each with its own SQLite database (`AppDatabase.getDatabase(context, profile)`).
- **Server upload:** the Settings screen can upload a profile to the server **once** (there is no ongoing sync). It also backs up and restores the databases to Downloads.
- **Navigation:** `MainActivity` → `PlayerSetupActivity` → `GameActivity` → `ResultsActivity` / `LeaderboardActivity` / `SettingsActivity`.
- **Migrations:** `MIGRATION_2_3` normalizes player-name separators from `", "` to `","`.
- **Stack:** Room (alpha, KSP), Coroutines 1.7.3, Compose BOM 2024.04.01 + Material 3. Min SDK 24, target/compile SDK 36, Java 11, Kotlin 2.1.0.
