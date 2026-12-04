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
            ['Bram', 4, 1, 0, 30, 7, 0.233, 4, 7, 0.571, 0, 1, 14, 29, 0.483, 1.64, 2, ['Allrounder']],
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
