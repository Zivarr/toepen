# Speelstijlen: weekly playstyle screen for group members

## Intent

Players in a group should be able to see how everyone plays: who klopt a lot, who folds, whose klops pay off. It started as a one-off analysis of the event logs (migration 008) and a shared claude.ai page. The user wants it inside the app instead, visible only to logged-in members of the group, without cluttering the UI, and refreshed once a week (Friday 14:00). A small notice on the group page tells players when new numbers are ready.

## Goals

- A **Speelstijlen** screen per server group, behind the existing login, for group members (and admins).
- Numbers computed **on the server** from `games.events`. The event log stays server-only (`LogEntry` is never sent to phones); only the computed per-player numbers go out.
- A **weekly snapshot**: the screen includes games started before the most recent Friday 14:00 Europe/Amsterdam. The numbers change once a week, matching the notice.
- An **in-app notice** on the group page from Friday 14:00 until the player opens the screen.

## Non-goals

- Push notifications (option B, rejected: needs push keys, subscriptions, a server cron, an installed PWA on iOS).
- A public or link-shared page; anything outside the login.
- Season filtering. All games with an event log count (the log exists since 2 Dec 2026).
- Backfilling old games. Games without `events` are simply not counted (backward compatibility rule).
- Local (unapproved) groups: they have no server data, so no screen, notice or link.

## Anti-goals

- A permanent new button or tab on the group page.
- Horizontal scrolling (same rule as the Ranglijst).
- Showing raw event logs to phones.

## Approaches considered

1. **Logged-in PWA screen + new API endpoint (chosen).** Fits "new features go in the PWA" and reuses login and group membership. The server computes the numbers because the logs never reach phones.
2. **Server-rendered PHP page at `/statistieken/<groep>`.** Always current, but either public (rejected by the user) or it needs a second login flow outside the PWA.
3. **claude.ai artifact refreshed weekly.** Already built as a prototype. The weekly refresh can't run unattended: only the user's PC can reach the database, and headless Claude there can't publish. It's also outside the app.

For the nudge: **in-app notice (chosen)** over real push notifications (see Non-goals).

## Design

### API: `GET /groups/{id}/playstyles` (auth `user`)

- The caller must be a member of the group (`group_members`) or an admin; otherwise 403, as `PATCH /groups/{id}` already does (unknown group: 404).
- **Cut-off:** the most recent Friday 14:00 Europe/Amsterdam at or before now, converted to UTC. Games count when `events IS NOT NULL AND deleted_at IS NULL AND started_at < cutoff`. `started_at` is stored in UTC, so compare instants (as with seasons).
- **Response:**
  ```json
  {
    "cutoff": "2026-12-04T13:00:00Z",
    "games": 6,
    "new_games": 6,
    "first_game_at": "2026-12-02T11:06:54Z",
    "last_game_at": "2026-12-04T11:34:26Z",
    "players": [
      { "name": "Frank", "games": 4, "wins": 2, "anitas": 0, "rounds": 30,
        "klops": 12, "klops_per_round": 0.4, "klop_rounds": 12, "klop_succeeded": 8,
        "klop_success": 0.667, "klops_near_out": 1, "reklops": 3,
        "rounds_with_klop": 28, "folded_on_klop": 11, "fold_rate": 0.393,
        "avg_penalty": 1.41, "boers": 0, "styles": ["Aanvaller"] }
    ]
  }
  ```
  `new_games` counts included games started at or after `cutoff − 7 days`; the notice needs it to be > 0. Ratios are `null` when their denominator is 0. `styles` is an empty list when the player has played fewer than 10 rounds ("Te weinig data" in the UI); otherwise a non-empty list (falls back to `["Allrounder"]`).
- **Computation**, per game, replaying events with a running score per seat (starting at 0; `p` adds to the score on penalty and fold; a boer takes 1 off, never below 0, as in `engine.ts`):
  - A player is *alive* in a round when their score is below `max_penalty_points` at the round's start; alive players get +1 `rounds`.
  - `klops`: klop events. `klops_near_out`: klops while score ≥ max − 2. `reklops`: a klop directly after another player's klop in the same round.
  - `klop_rounds` / `klop_succeeded`: rounds where the player klopte at least once; succeeded if they neither folded nor took a penalty that round.
  - `rounds_with_klop` / `folded_on_klop`: for each alive player, rounds in which anyone klopte; folded if the player has a fold event in that round.
  - `avg_penalty`: mean `p` of the player's penalty events. `wins`: `winner_player_id`. `anitas`: `is_anita`.
  - Players are identified by `game_players.seat` → `player_id`, resolving `merged_into_player_id` to the surviving player; names come from `players`.
- **Styles** (thresholds as constants, in this order, any combination):
  - *Wanhoopsklopper*: klops ≥ 3 and klops_near_out / klops ≥ 0.5
  - *Aanvaller*: klops_per_round ≥ 0.33 and fold_rate < 0.45
  - *Gokker*: klops ≥ 3 and klop_success ≤ 0.35
  - *Scherpschutter*: klops ≥ 3, klops_per_round ≤ 0.2 and klop_success ≥ 0.8
  - *Voorzichtig*: fold_rate ≥ 0.7
- Sort players by games desc, wins desc, name.
- The reference implementation is the prototype script `speelstijl.py` (in `Documents/Toepen-speelstijl/`). On the 6 live games it gives Frank: Aanvaller, Ravi: Wanhoopsklopper, Tim: Scherpschutter, Rim: Scherpschutter + Voorzichtig, Jarno: Gokker, others: Allrounder. Port the logic to PHP; use these as a test fixture.
- Pure computation lives in its own class (e.g. `src/Playstyles.php`) so PHPUnit can test it without HTTP.

### PWA

- **Route** `#/g/<key>/speelstijlen` → `screens/Playstyles.tsx`. Server groups only; a local group key shows the "not found" fallback the other screens use.
- **Data:** fetch the endpoint on open. Cache the last response per group in Dexie (a new table or a key-value store) so the screen opens offline with the last snapshot; show "Bijgewerkt tot vrijdag <datum> 14:00" from `cutoff`.
- **Screen** (Dutch, mobile-first, no horizontal scroll):
  - Title "Speelstijlen", subline "<n> partijen sinds <datum> · elke vrijdag om 14:00 bijgewerkt".
  - Summary sentence: "<X> klopt het vaakst, <Y> past het vaakst, en de klops van <Z> slagen het best." Ties list all names; the third uses only players with ≥ 3 klops.
  - **Speelstijlkaart:** hand-drawn SVG scatter (no chart library), x = klops per ronde, y = past bij klop (0–100%), dashed group-average lines, corner labels (voorzichtig / klopt veel, haakt snel af / taai, wacht af / aanvallend), labelled dots that avoid overlapping (Ruben and Rick sit almost on the same spot in today's data).
  - **Player cards:** name, style tags, four headline numbers (klops per ronde, klop slaagt, past bij klop, gewonnen x van y). Tap to unfold the rest (Anita's, rondes, klops, klops op 8+, terugklops, gem. strafpunten, boeren), like Ranglijst rows.
  - Collapsible "Hoe lees je dit?" with the definitions and style rules, and the caveat that few games can swing the picture.
  - Empty state: "Nog geen partijen met speelverloop. Vanaf de volgende partij komt hier meer te staan."
- **Notice on `GroupHome`:** one line at the top, "Nieuwe speelstijlen van deze week →", linking to the screen.
  - Shown when the group is a server group, the response has `games > 0`, and the stored "seen cut-off" for this group is older than the response's `cutoff`. It also requires at least one included game started after the previous cut-off, so a week without games shows no notice.
  - Opening the screen stores the current `cutoff` as seen (per group, on the device).
  - GroupHome fetches the endpoint in the background (best effort; offline or error means no notice and no error message).
- **Ranglijst:** a small text link at the bottom, "Speelstijlen ›", as the always-available entry point.

### Testing

- PHPUnit: membership (member 200, non-member 404, admin 200), cut-off (a game after Friday 14:00 Amsterdam is excluded, including across DST), a fixture replay that reproduces the numbers and styles above, merged players, games without events ignored, deleted games ignored.
- Vitest: notice visibility (seen vs new cut-off, week without games, local group), summary-sentence ties, label placement doesn't overlap for two near-identical points.
- Playwright: optional smoke test that the screen renders with a mocked response.

### Deploy

No migration. Normal upload via `node scripts/make-upload.mjs` (DEPLOY.md).

## Left to the builder

- Exact Dexie storage shape for the cached response and the seen cut-off.
- CSS details, as long as they follow the existing screens' look.
- Whether the Playwright smoke test is worth it.

## Afterwards

- Delete the claude.ai prototype page ("Toepen – Speelstijlen") once the screen is live (the user confirms the delete).
- Remove `Documents/Toepen-speelstijl/` once the PHP port reproduces its numbers.
