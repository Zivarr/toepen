# Klop counter + Mattenklopper title — design

Date: 2026-11-30. Approved by the user in conversation.

## Why
The group wants to know who knocks ("klopt") the most, as a season title next to Kampioen, Anita, Boer and Paskoning.

## Goals
- Count per player, per game, how often they knocked.
- Show it on the Ranglijst ("Geklopt") and as the season title **🧹 Mattenklopper**.

## Non-goals
- No backfill: past games keep 0 klops.
- Results screen does not show klops per game (passes aren't shown there either).
- Android app is not changed.

## Approaches
1. **Mirror `fold_count` through every layer (chosen).** Engine state → `toUpload` → `Validate.php` → `game_players.klop_count` → `GET /groups` → `stats.ts` → UI. Proven path, small change.
2. A separate per-klop event log — more data and work for the same title. Rejected.
3. Deriving klops from scores — impossible, scores don't encode klops. Rejected.

UI choice (user picked A over a per-row Klop button): tap Klop, then pick a name.

## Design
**Game screen**
- "Klop! (Punten: n)" opens a dialog "Wie klopt?" with one button per player still in, plus "Annuleren".
- Picking a name: round points +1 and that player's klop count +1. Cancel: nothing changes.
- A klop gets an undo snapshot (round points + klop counts). Undo history still clears on "Volgende ronde", as today.
- The `klop` action now carries `name`; ignore it for unknown or eliminated players (same guard as penalty/fold/boer).

**Data**
- Migration `007_klop_count.sql`: `game_players.klop_count INT NOT NULL DEFAULT 0` after `fold_count`. Run by hand in phpMyAdmin before uploading `api/`; bullet in DEPLOY.md.
- `Validate.php`: `klop_count` optional, int ≥ 0, default 0 (Dutch error "ongeldige klop_count"-style, matching fold).
- `Groups.php` insert + `toApi` include `klop_count`.

**Backward compatibility** (CLAUDE.md rule): missing `klop_count` = 0 everywhere — resumed pre-update games (state without `klops`), queued outbox games, pending sync requests, IndexedDB caches, and old undo snapshots without `roundPoints`/`klops` (undo then keeps current values for those fields).

**Ranglijst**: stat button "Geklopt" next to "Gepast"; also in the unfolded row details.

**Season titles**: `mattenklopper: top(stats, p => p.klops)` — same rules as Paskoning (ties share, hidden at max 0). Shown on the group page and "Vorige seizoenen", after Paskoning, icon 🧹.

## Left to the builder
Exact dialog component (reuse `Dialog.tsx`), test layout, CSS details.
