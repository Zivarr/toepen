<?php
declare(strict_types=1);

require_once __DIR__ . '/TestCase.php';

final class PlaystylesTest extends TestCase
{
    /** @return list<array> the fixture games in compute() input form */
    private function fixtureGames(): array
    {
        $raw = json_decode((string)file_get_contents(__DIR__ . '/fixtures/playstyles_games.json'), true);
        return array_map(fn(array $g) => [
            'max_penalty_points' => $g['max_penalty_points'],
            'winner' => $g['winner'],
            'players' => array_map(fn(array $p) => ['name' => $p['name'], 'is_anita' => $p['is_anita']], $g['players']),
            'events' => $g['events'],
        ], $raw);
    }

    private static function utc(string $s): DateTimeImmutable
    {
        return new DateTimeImmutable($s, new DateTimeZone('UTC'));
    }

    public function test_fixture_reproduces_reference_numbers(): void
    {
        $rows = Playstyles::compute($this->fixtureGames());
        // name, games, wins, anitas, rounds, klops, klops_per_round, klop_succeeded, klop_rounds, klop_success,
        // klops_near_out, reklops, folded_on_klop, rounds_with_klop, fold_rate, avg_penalty, boers, styles
        $expected = [
            ['Eva', 6, 1, 2, 47, 11, 0.234, 8, 11, 0.727, 1, 2, 20, 44, 0.455, 1.5, 2, ['Allrounder']],
            ['Floor', 6, 1, 1, 48, 8, 0.167, 7, 8, 0.875, 0, 1, 23, 46, 0.5, 1.58, 2, ['Scherpschutter']],
            ['Gijs', 4, 2, 0, 30, 12, 0.4, 8, 12, 0.667, 1, 3, 11, 28, 0.393, 1.41, 0, ['Aanvaller']],
            ['Bram', 4, 1, 0, 31, 7, 0.226, 4, 7, 0.571, 0, 1, 14, 29, 0.483, 1.64, 2, ['Allrounder']],
            ['Cas', 4, 0, 2, 31, 9, 0.29, 4, 9, 0.444, 6, 1, 17, 30, 0.567, 1.5, 0, ['Wanhoopsklopper']],
            ['Anna', 2, 1, 0, 19, 3, 0.158, 3, 3, 1.0, 0, 0, 14, 18, 0.778, 1.25, 0, ['Scherpschutter', 'Voorzichtig']],
            ['Daan', 2, 0, 1, 14, 3, 0.214, 0, 3, 0.0, 1, 0, 8, 13, 0.615, 1.43, 0, ['Gokker']],
            ['Hanna', 2, 0, 0, 16, 2, 0.125, 2, 2, 1.0, 0, 1, 10, 15, 0.667, 1.29, 0, ['Allrounder']],
        ];
        $keys = ['name', 'games', 'wins', 'anitas', 'rounds', 'klops', 'klops_per_round', 'klop_succeeded', 'klop_rounds',
            'klop_success', 'klops_near_out', 'reklops', 'folded_on_klop', 'rounds_with_klop', 'fold_rate', 'avg_penalty',
            'boers', 'styles'];
        $this->assertSame(array_column($expected, 0), array_column($rows, 'name'));
        foreach ($expected as $i => $e) {
            foreach ($keys as $k => $key) {
                $actual = $rows[$i][$key];
                if (is_float($e[$k])) {
                    $this->assertEqualsWithDelta($e[$k], $actual, 0.0001, "{$e[0]}.$key");
                } else {
                    $this->assertSame($e[$k], $actual, "{$e[0]}.$key");
                }
            }
        }
    }

    public function test_player_without_klops_has_null_ratios(): void
    {
        $rows = Playstyles::compute([[
            'max_penalty_points' => 10,
            'winner' => 'B',
            'players' => [['name' => 'A', 'is_anita' => false], ['name' => 'B', 'is_anita' => false]],
            'events' => [
                ['r' => 1, 't' => 'penalty', 's' => 0, 'ms' => 1000, 'p' => 1],
                ['r' => 2, 't' => 'penalty', 's' => 0, 'ms' => 2000, 'p' => 1],
            ],
        ]]);
        $a = $rows[array_search('A', array_column($rows, 'name'), true)];
        $this->assertSame(0.0, $a['klops_per_round']);
        $this->assertNull($a['klop_success']);
        $this->assertNull($a['fold_rate']);
        $this->assertSame(1.0, $a['avg_penalty']);
        $this->assertSame([], $a['styles']);
    }

    public function test_boer_lowers_the_replayed_score(): void
    {
        // A: 9 points, boer (8), folds a 2-point round (9), so A is still in for round 3.
        $rows = Playstyles::compute([[
            'max_penalty_points' => 10,
            'winner' => 'B',
            'players' => [['name' => 'A', 'is_anita' => false], ['name' => 'B', 'is_anita' => false]],
            'events' => [
                ['r' => 1, 't' => 'penalty', 's' => 0, 'ms' => 1, 'p' => 9],
                ['r' => 2, 't' => 'boer', 's' => 0, 'ms' => 2],
                ['r' => 2, 't' => 'klop', 's' => 1, 'ms' => 3],
                ['r' => 2, 't' => 'fold', 's' => 0, 'ms' => 4, 'p' => 1],
                ['r' => 3, 't' => 'klop', 's' => 1, 'ms' => 5],
                ['r' => 3, 't' => 'fold', 's' => 0, 'ms' => 6, 'p' => 1],
            ],
        ]]);
        $a = $rows[array_search('A', array_column($rows, 'name'), true)];
        // Without the boer drop A would be at 10 after round 2 and out for round 3.
        $this->assertSame(3, $a['rounds']);
        $this->assertSame(2, $a['rounds_with_klop']);
        $this->assertSame(2, $a['folded_on_klop']);
    }

    public function test_boer_never_goes_below_zero(): void
    {
        $rows = Playstyles::compute([[
            'max_penalty_points' => 2,
            'winner' => 'B',
            'players' => [['name' => 'A', 'is_anita' => false], ['name' => 'B', 'is_anita' => false]],
            'events' => [
                ['r' => 1, 't' => 'boer', 's' => 0, 'ms' => 1],
                ['r' => 2, 't' => 'penalty', 's' => 0, 'ms' => 2, 'p' => 2],
                ['r' => 3, 't' => 'penalty', 's' => 1, 'ms' => 3, 'p' => 1],
            ],
        ]]);
        $a = $rows[array_search('A', array_column($rows, 'name'), true)];
        // 0 → boer stays 0 → +2 = 2 = max: out before round 3.
        $this->assertSame(2, $a['rounds']);
    }

    public function test_unknown_event_type_and_bad_seat_are_skipped(): void
    {
        $rows = Playstyles::compute([[
            'max_penalty_points' => 10,
            'winner' => null,
            'players' => [['name' => 'A', 'is_anita' => false]],
            'events' => [
                ['r' => 1, 't' => 'x', 's' => 0, 'ms' => 1000],
                ['r' => 1, 't' => 'klop', 's' => 99, 'ms' => 1500],
                ['r' => 1, 't' => 'klop', 's' => 0, 'ms' => 2000],
            ],
        ]]);
        $this->assertCount(1, $rows);
        $this->assertSame(1, $rows[0]['klops']);
        $this->assertSame(1, $rows[0]['rounds']);
    }

    private function cutoffNow(): DateTimeImmutable
    {
        return Playstyles::cutoff(new DateTimeImmutable('now', new DateTimeZone('UTC')));
    }

    /**
     * Writes a game straight into the database so started_at can be set freely.
     * @param list<string> $players seat order; the first one wins
     */
    private function insertGame(int $groupId, DateTimeImmutable $startedAt, array $players, ?array $events, bool $deleted = false): string
    {
        $pdo = $this->pdo();
        $id = sprintf('00000000-0000-4000-8000-%012d', random_int(0, 999999999999));
        $ids = [];
        foreach ($players as $name) {
            $st = $pdo->prepare('SELECT id FROM players WHERE group_id = ? AND name = ?');
            $st->execute([$groupId, $name]);
            $ids[] = (int)($st->fetchColumn() ?: GroupHandlers::createPlayer($pdo, $groupId, $name));
        }
        $creator = (int)$pdo->query('SELECT id FROM users ORDER BY id LIMIT 1')->fetchColumn();
        $pdo->prepare(
            'INSERT INTO games (id, group_id, recorded_by, started_at, duration_ms, max_penalty_points, ended_early, winner_player_id, deleted_at, events)
             VALUES (?, ?, ?, ?, 60000, 10, 0, ?, ?, ?)'
        )->execute([
            $id, $groupId, $creator, $startedAt->format('Y-m-d H:i:s'), $ids[0],
            $deleted ? $startedAt->format('Y-m-d H:i:s') : null,
            $events === null ? null : json_encode($events),
        ]);
        foreach ($ids as $seat => $pid) {
            $pdo->prepare('INSERT INTO game_players (game_id, player_id, seat, final_score, boer_count) VALUES (?, ?, ?, 0, 0)')
                ->execute([$id, $pid, $seat]);
        }
        return $id;
    }

    private const EVENTS = [['r' => 1, 't' => 'klop', 's' => 0, 'ms' => 1000], ['r' => 1, 't' => 'penalty', 's' => 1, 'ms' => 2000, 'p' => 2]];

    public function test_member_gets_playstyles(): void
    {
        $tim = $this->makeUser('tim');
        $g = Groups::create($this->pdo(), 'Werk', $tim['id'], 10);
        $this->insertGame($g, $this->cutoffNow()->modify('-1 day'), ['Tim', 'Ravi'], self::EVENTS);
        $r = $this->call('GET', "/groups/$g/playstyles", null, $tim['token']);
        $this->assertSame(200, $r->status);
        $this->assertSame(1, $r->body['games']);
        $this->assertSame(['Tim', 'Ravi'], array_column($r->body['players'], 'name'));
        $this->assertStringEndsWith('Z', $r->body['cutoff']);
        $this->assertSame($this->cutoffNow()->format('Y-m-d\TH:i:s\Z'), $r->body['cutoff']);
    }

    public function test_non_member_gets_403(): void
    {
        $tim = $this->makeUser('tim');
        $eve = $this->makeUser('eve');
        $g = Groups::create($this->pdo(), 'Werk', $tim['id'], 10);
        $this->assertSame(403, $this->call('GET', "/groups/$g/playstyles", null, $eve['token'])->status);
    }

    public function test_admin_non_member_gets_200(): void
    {
        $tim = $this->makeUser('tim');
        $admin = $this->makeUser('admin', true);
        $g = Groups::create($this->pdo(), 'Werk', $tim['id'], 10);
        $this->assertSame(200, $this->call('GET', "/groups/$g/playstyles", null, $admin['token'])->status);
    }

    public function test_unknown_group_404(): void
    {
        $tim = $this->makeUser('tim');
        $this->assertSame(404, $this->call('GET', '/groups/999/playstyles', null, $tim['token'])->status);
    }

    public function test_games_after_cutoff_deleted_or_without_events_are_ignored(): void
    {
        $tim = $this->makeUser('tim');
        $g = Groups::create($this->pdo(), 'Werk', $tim['id'], 10);
        $c = $this->cutoffNow();
        $this->insertGame($g, $c->modify('-1 day'), ['Tim', 'Ravi'], self::EVENTS);
        $this->insertGame($g, $c->modify('+1 second'), ['Tim', 'Ravi'], self::EVENTS);
        $this->insertGame($g, $c->modify('-2 days'), ['Tim', 'Ravi'], self::EVENTS, true);
        $this->insertGame($g, $c->modify('-3 days'), ['Tim', 'Ravi'], null);
        $r = $this->call('GET', "/groups/$g/playstyles", null, $tim['token']);
        $this->assertSame(1, $r->body['games']);
        $this->assertSame(1, $r->body['players'][0]['games']);
    }

    public function test_new_games_counts_only_last_week(): void
    {
        $tim = $this->makeUser('tim');
        $g = Groups::create($this->pdo(), 'Werk', $tim['id'], 10);
        $c = $this->cutoffNow();
        $this->insertGame($g, $c->modify('-8 days'), ['Tim', 'Ravi'], self::EVENTS);
        $last = $c->modify('-1 day');
        $this->insertGame($g, $last, ['Tim', 'Ravi'], self::EVENTS);
        $r = $this->call('GET', "/groups/$g/playstyles", null, $tim['token']);
        $this->assertSame(2, $r->body['games']);
        $this->assertSame(1, $r->body['new_games']);
        $this->assertSame($c->modify('-8 days')->format('Y-m-d\TH:i:s\Z'), $r->body['first_game_at']);
        $this->assertSame($last->format('Y-m-d\TH:i:s\Z'), $r->body['last_game_at']);
    }

    public function test_empty_group_has_zero_games(): void
    {
        $tim = $this->makeUser('tim');
        $g = Groups::create($this->pdo(), 'Werk', $tim['id'], 10);
        $r = $this->call('GET', "/groups/$g/playstyles", null, $tim['token']);
        $this->assertSame(0, $r->body['games']);
        $this->assertSame(0, $r->body['new_games']);
        $this->assertNull($r->body['first_game_at']);
        $this->assertSame([], $r->body['players']);
    }

    public function test_merged_player_counts_under_surviving_name(): void
    {
        $tim = $this->makeUser('tim');
        $g = Groups::create($this->pdo(), 'Werk', $tim['id'], 10);
        $this->insertGame($g, $this->cutoffNow()->modify('-1 day'), ['Timo', 'Ravi'], self::EVENTS);
        $timId = GroupHandlers::createPlayer($this->pdo(), $g, 'Tim');
        $this->pdo()->prepare('UPDATE players SET merged_into_player_id = ? WHERE group_id = ? AND name = ?')
            ->execute([$timId, $g, 'Timo']);
        $r = $this->call('GET', "/groups/$g/playstyles", null, $tim['token']);
        $names = array_column($r->body['players'], 'name');
        $this->assertContains('Tim', $names);
        $this->assertNotContains('Timo', $names);
        $this->assertSame(1, $r->body['players'][array_search('Tim', $names, true)]['wins']);
    }

    public function test_cutoff_winter_and_summer(): void
    {
        $f = fn(string $now) => Playstyles::cutoff(self::utc($now))->format('Y-m-d\TH:i:s\Z');
        $this->assertSame('2026-12-04T13:00:00Z', $f('2026-12-04T13:00:00Z'));
        $this->assertSame('2026-11-27T13:00:00Z', $f('2026-12-04T12:59:59Z'));
        $this->assertSame('2026-12-04T13:00:00Z', $f('2026-12-07T09:00:00Z'));
        $this->assertSame('2026-07-10T12:00:00Z', $f('2026-07-10T12:00:00Z'));
        $this->assertSame('2026-07-03T12:00:00Z', $f('2026-07-10T11:59:00Z'));
    }
}
