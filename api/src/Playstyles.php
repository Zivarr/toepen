<?php
declare(strict_types=1);

/**
 * Per-player playstyle numbers, computed from the games' event logs.
 * The logs never leave the server; only these numbers do.
 */
final class Playstyles
{
    public const MIN_ROUNDS = 10;
    public const NEAR_OUT = 2;
    public const MIN_KLOPS = 3;
    public const DESPERATE_SHARE = 0.5;
    public const ATTACKER_KLOPS_PER_ROUND = 0.33;
    public const ATTACKER_MAX_FOLD_RATE = 0.45;
    public const GAMBLER_MAX_SUCCESS = 0.35;
    public const SHARPSHOOTER_MAX_KLOPS_PER_ROUND = 0.2;
    public const SHARPSHOOTER_MIN_SUCCESS = 0.8;
    public const CAUTIOUS_FOLD_RATE = 0.7;

    private const COUNTERS = ['games', 'wins', 'anitas', 'rounds', 'klops', 'klop_rounds', 'klop_succeeded',
        'klops_near_out', 'reklops', 'rounds_with_klop', 'folded_on_klop', 'boers'];

    /** The most recent Friday 14:00 Europe/Amsterdam at or before $now, as a UTC instant. */
    public static function cutoff(DateTimeImmutable $now): DateTimeImmutable
    {
        $local = $now->setTimezone(new DateTimeZone('Europe/Amsterdam'));
        $daysBack = ((int)$local->format('N') - 5 + 7) % 7;
        $c = $local->modify("-$daysBack days")->setTime(14, 0);
        if ($c > $local) {
            $c = $c->modify('-7 days')->setTime(14, 0);
        }
        return $c->setTimezone(new DateTimeZone('UTC'));
    }

    /**
     * The weekly snapshot for one group: games with an event log started before the last Friday 14:00.
     * @return array{cutoff:string, games:int, new_games:int, first_game_at:?string, last_game_at:?string, players:list<array>}
     */
    public static function forGroup(PDO $pdo, int $groupId, DateTimeImmutable $now): array
    {
        $cutoff = self::cutoff($now);
        $weekAgo = $cutoff->modify('-7 days');
        $fmt = fn(DateTimeImmutable $d) => $d->format('Y-m-d H:i:s');
        $st = $pdo->prepare(
            'SELECT g.id, g.started_at, g.max_penalty_points, g.events, COALESCE(wm.name, w.name) AS winner
             FROM games g
             LEFT JOIN players w ON w.id = g.winner_player_id
             LEFT JOIN players wm ON wm.id = w.merged_into_player_id
             WHERE g.group_id = ? AND g.events IS NOT NULL AND g.deleted_at IS NULL AND g.started_at < ?
             ORDER BY g.started_at, g.id'
        );
        $st->execute([$groupId, $fmt($cutoff)]);
        $rows = $st->fetchAll(PDO::FETCH_ASSOC);

        $seats = $pdo->prepare(
            'SELECT COALESCE(pm.name, p.name) AS name, gp.is_anita
             FROM game_players gp
             JOIN players p ON p.id = gp.player_id
             LEFT JOIN players pm ON pm.id = p.merged_into_player_id
             WHERE gp.game_id = ? ORDER BY gp.seat'
        );
        $games = [];
        $newGames = 0;
        foreach ($rows as $row) {
            $seats->execute([$row['id']]);
            $games[] = [
                'max_penalty_points' => (int)$row['max_penalty_points'],
                'winner' => $row['winner'],
                'players' => array_map(
                    fn(array $p) => ['name' => (string)$p['name'], 'is_anita' => (bool)$p['is_anita']],
                    $seats->fetchAll(PDO::FETCH_ASSOC)
                ),
                'events' => json_decode((string)$row['events'], true) ?: [],
            ];
            if ($row['started_at'] >= $fmt($weekAgo)) {
                $newGames++;
            }
        }
        $iso = fn(?string $dt) => $dt === null ? null : str_replace(' ', 'T', $dt) . 'Z';
        return [
            'cutoff' => $cutoff->format('Y-m-d\TH:i:s\Z'),
            'games' => count($games),
            'new_games' => $newGames,
            'first_game_at' => $iso($rows[0]['started_at'] ?? null),
            'last_game_at' => $iso($rows === [] ? null : $rows[count($rows) - 1]['started_at']),
            'players' => self::compute($games),
        ];
    }

    /**
     * @param list<array{max_penalty_points:int, winner:?string, players:list<array{name:string,is_anita:bool}>, events:list<array>}> $games
     * @return list<array<string,mixed>>
     */
    public static function compute(array $games): array
    {
        $st = [];
        $penalties = [];
        $add = function (string $name, string $key, int $n = 1) use (&$st): void {
            $st[$name] ??= array_fill_keys(self::COUNTERS, 0);
            $st[$name][$key] += $n;
        };

        foreach ($games as $g) {
            $names = array_map(fn(array $p) => (string)$p['name'], $g['players']);
            $max = (int)$g['max_penalty_points'];
            $score = array_fill_keys($names, 0);
            foreach ($g['players'] as $p) {
                $add($p['name'], 'games');
                if (!empty($p['is_anita'])) {
                    $add($p['name'], 'anitas');
                }
            }
            if (($g['winner'] ?? null) !== null && isset($score[$g['winner']])) {
                $add($g['winner'], 'wins');
            }

            $rounds = [];
            foreach ($g['events'] as $e) {
                $rounds[(int)($e['r'] ?? 0)][] = $e;
            }
            ksort($rounds);

            foreach ($rounds as $events) {
                $alive = array_values(array_filter($names, fn(string $n) => $score[$n] < $max));
                foreach ($alive as $n) {
                    $add($n, 'rounds');
                }
                $kloppers = [];
                $losers = [];
                $folded = [];
                foreach ($events as $e) {
                    $n = $names[$e['s'] ?? -1] ?? null;
                    if ($n === null) {
                        continue;
                    }
                    switch ($e['t'] ?? null) {
                        case 'klop':
                            $add($n, 'klops');
                            if ($score[$n] >= $max - self::NEAR_OUT) {
                                $add($n, 'klops_near_out');
                            }
                            if ($kloppers !== [] && end($kloppers) !== $n) {
                                $add($n, 'reklops');
                            }
                            $kloppers[] = $n;
                            break;
                        case 'penalty':
                            $score[$n] += (int)($e['p'] ?? 0);
                            $penalties[$n][] = (int)($e['p'] ?? 0);
                            $losers[$n] = true;
                            break;
                        case 'fold':
                            $score[$n] += (int)($e['p'] ?? 0);
                            $losers[$n] = true;
                            $folded[$n] = true;
                            break;
                        case 'boer':
                            // As in engine.ts: a boer takes a point off, never below 0.
                            $score[$n] = max(0, $score[$n] - 1);
                            $add($n, 'boers');
                            break;
                    }
                }
                foreach (array_unique($kloppers) as $k) {
                    $add($k, 'klop_rounds');
                    if (!isset($losers[$k])) {
                        $add($k, 'klop_succeeded');
                    }
                }
                if ($kloppers !== []) {
                    foreach ($alive as $n) {
                        $add($n, 'rounds_with_klop');
                        if (isset($folded[$n])) {
                            $add($n, 'folded_on_klop');
                        }
                    }
                }
            }
        }

        $rows = [];
        foreach ($st as $name => $s) {
            $p = $penalties[$name] ?? [];
            $r = ['name' => (string)$name] + [
                'games' => $s['games'],
                'wins' => $s['wins'],
                'anitas' => $s['anitas'],
                'rounds' => $s['rounds'],
                'klops' => $s['klops'],
                'klops_per_round' => self::ratio($s['klops'], $s['rounds']),
                'klop_rounds' => $s['klop_rounds'],
                'klop_succeeded' => $s['klop_succeeded'],
                'klop_success' => self::ratio($s['klop_succeeded'], $s['klop_rounds']),
                'klops_near_out' => $s['klops_near_out'],
                'reklops' => $s['reklops'],
                'rounds_with_klop' => $s['rounds_with_klop'],
                'folded_on_klop' => $s['folded_on_klop'],
                'fold_rate' => self::ratio($s['folded_on_klop'], $s['rounds_with_klop']),
                'avg_penalty' => $p === [] ? null : round(array_sum($p) / count($p), 2),
                'boers' => $s['boers'],
            ];
            $r['styles'] = self::styles($r);
            $rows[] = $r;
        }
        usort($rows, fn(array $a, array $b) => [$b['games'], $b['wins'], $a['name']] <=> [$a['games'], $a['wins'], $b['name']]);
        return $rows;
    }

    private static function ratio(int $a, int $b): ?float
    {
        return $b === 0 ? null : round($a / $b, 3);
    }

    /** @return list<string> */
    private static function styles(array $r): array
    {
        if ($r['rounds'] < self::MIN_ROUNDS) {
            return [];
        }
        $klops = $r['klops'];
        $fold = $r['fold_rate'] ?? 0.0;
        $out = [];
        if ($klops >= self::MIN_KLOPS && $r['klops_near_out'] / $klops >= self::DESPERATE_SHARE) {
            $out[] = 'Wanhoopsklopper';
        }
        if ($r['klops_per_round'] >= self::ATTACKER_KLOPS_PER_ROUND && $fold < self::ATTACKER_MAX_FOLD_RATE) {
            $out[] = 'Aanvaller';
        }
        if ($klops >= self::MIN_KLOPS && $r['klop_success'] <= self::GAMBLER_MAX_SUCCESS) {
            $out[] = 'Gokker';
        }
        if ($klops >= self::MIN_KLOPS && $r['klops_per_round'] <= self::SHARPSHOOTER_MAX_KLOPS_PER_ROUND
            && $r['klop_success'] >= self::SHARPSHOOTER_MIN_SUCCESS) {
            $out[] = 'Scherpschutter';
        }
        if ($fold >= self::CAUTIOUS_FOLD_RATE) {
            $out[] = 'Voorzichtig';
        }
        return $out === [] ? ['Allrounder'] : $out;
    }
}
