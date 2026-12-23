<?php
declare(strict_types=1);

/** Input validation shared by POST /games and sync requests. */
final class Validate
{
    private const EVENT_TYPES = ['klop', 'penalty', 'fold', 'boer'];
    private const MAX_EVENTS = 5000;

    /**
     * Normalises a game's event log. A bad log never rejects the game: it is dropped (null) and logged.
     *
     * @return ?array<int,array{r:int,t:string,s:int,ms:int,p?:int}>
     */
    private static function events(mixed $raw, int $playerCount, string $gameId): ?array
    {
        if ($raw === null) {
            return null;
        }
        $drop = static function (string $reason) use ($gameId): null {
            error_log("toepen: dropped invalid event log for game $gameId: $reason");
            return null;
        };
        if (!is_array($raw) || !array_is_list($raw)) {
            return $drop('not a list');
        }
        if (count($raw) > self::MAX_EVENTS) {
            return $drop('more than ' . self::MAX_EVENTS . ' entries');
        }
        $out = [];
        foreach ($raw as $i => $e) {
            if (!is_array($e)) {
                return $drop("entry $i is not an object");
            }
            $r = $e['r'] ?? null;
            $t = $e['t'] ?? null;
            $s = $e['s'] ?? null;
            $ms = $e['ms'] ?? null;
            if (!is_int($r) || $r < 1 || !in_array($t, self::EVENT_TYPES, true)
                || !is_int($s) || $s < 0 || $s >= $playerCount || !is_int($ms) || $ms < 0) {
                return $drop("entry $i is invalid");
            }
            $entry = ['r' => $r, 't' => $t, 's' => $s, 'ms' => $ms];
            if (array_key_exists('p', $e)) {
                if (!is_int($e['p']) || $e['p'] < 0) {
                    return $drop("entry $i has an invalid p");
                }
                $entry['p'] = $e['p'];
            }
            $out[] = $entry;
        }
        return $out;
    }

    private static function fail(string $reason): never
    {
        throw new ApiError(422, 'validation_failed', 'Ongeldig spel: ' . $reason . '.');
    }

    /**
     * Validates and normalises a GameUpload.
     *
     * @return array{id:string, group_id:?int, started_at:string, duration_ms:int, max_penalty_points:int,
     *               ended_early:bool, winner:?string, players:array<int,array{name:string,final_score:int,boer_count:int,is_anita:bool,fold_count:int,klop_count:int}>,
     *               events:?array<int,array{r:int,t:string,s:int,ms:int,p?:int}>}
     *         started_at is returned as a UTC "Y-m-d H:i:s" string, ready for the database.
     */
    public static function gameUpload(array $g, bool $requireGroupId = true): array
    {
        $groupId = null;
        if ($requireGroupId) {
            if (!is_int($g['group_id'] ?? null)) {
                self::fail('groep ontbreekt');
            }
            $groupId = $g['group_id'];
        }

        $id = $g['id'] ?? null;
        if (!is_string($id) || !preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $id)) {
            self::fail('ongeldig spel-id');
        }

        $max = $g['max_penalty_points'] ?? null;
        if (!is_int($max) || $max < 1 || $max > 100) {
            self::fail('strafpunten-limiet moet tussen 1 en 100 liggen');
        }

        $duration = $g['duration_ms'] ?? null;
        if (!is_int($duration) || $duration < 0) {
            self::fail('ongeldige speelduur');
        }

        $endedEarly = $g['ended_early'] ?? false;
        if (!is_bool($endedEarly)) {
            self::fail('ongeldige waarde voor voortijdig beëindigd');
        }

        $startedAt = self::parseStartedAt($g['started_at'] ?? null);

        $rawPlayers = $g['players'] ?? null;
        if (!is_array($rawPlayers) || !array_is_list($rawPlayers)) {
            self::fail('spelers ontbreken');
        }
        $count = count($rawPlayers);
        if ($count < 2 || $count > 8) {
            self::fail('een spel heeft 2 tot 8 spelers');
        }

        $players = [];
        $seen = [];
        $anitas = 0;
        foreach ($rawPlayers as $p) {
            if (!is_array($p) || !is_string($p['name'] ?? null)) {
                self::fail('ongeldige speler');
            }
            $name = Names::titleCase($p['name']);
            $len = mb_strlen($name, 'UTF-8');
            if ($len < 1 || $len > 40) {
                self::fail('spelersnaam moet 1 tot 40 tekens zijn');
            }
            $key = Names::normalise($name);
            if (isset($seen[$key])) {
                self::fail('dubbele spelersnaam');
            }
            $seen[$key] = true;

            $boer = $p['boer_count'] ?? 0;
            if (!is_int($boer) || $boer < 0) {
                self::fail('ongeldig aantal boeren');
            }
            // A boer takes a point off, also below 0, so the lowest possible score is minus the boer count.
            $score = $p['final_score'] ?? null;
            if (!is_int($score) || $score < -$boer || $score > $max) {
                self::fail('score moet tussen min het aantal boeren en het maximum liggen');
            }
            $fold = $p['fold_count'] ?? 0;
            if (!is_int($fold) || $fold < 0) {
                self::fail('ongeldig aantal keer gepast');
            }
            $klop = $p['klop_count'] ?? 0;
            if (!is_int($klop) || $klop < 0) {
                self::fail('ongeldig aantal keer geklopt');
            }
            $anita = $p['is_anita'] ?? false;
            if (!is_bool($anita)) {
                self::fail('ongeldige anita');
            }
            if ($anita) {
                if (++$anitas > 1) {
                    self::fail('maar één anita per spel');
                }
                if ($score !== $max) {
                    self::fail('anita moet het maximum hebben');
                }
            }
            $players[] = ['name' => $name, 'final_score' => $score, 'boer_count' => $boer, 'is_anita' => $anita, 'fold_count' => $fold, 'klop_count' => $klop];
        }

        $events = self::events($g['events'] ?? null, $count, $id);

        $winner = $g['winner'] ?? null;
        if ($winner !== null) {
            if (!is_string($winner)) {
                self::fail('ongeldige winnaar');
            }
            $winnerKey = Names::normalise($winner);
            if (!isset($seen[$winnerKey])) {
                self::fail('winnaar speelt niet mee');
            }
            foreach ($players as $p) {
                if (Names::normalise($p['name']) === $winnerKey) {
                    $winner = $p['name'];
                    break;
                }
            }
            if ($endedEarly) {
                self::fail('een voortijdig beëindigd spel heeft geen winnaar');
            }
        }

        return [
            'id' => strtolower($id),
            'group_id' => $groupId,
            'started_at' => $startedAt,
            'duration_ms' => $duration,
            'max_penalty_points' => $max,
            'ended_early' => $endedEarly,
            'winner' => $winner,
            'players' => $players,
            'events' => $events,
        ];
    }

    /** ISO 8601 with a mandatory offset (or Z) to UTC "Y-m-d H:i:s". */
    public static function parseStartedAt(mixed $value): string
    {
        $re = '/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})$/i';
        if (!is_string($value) || !preg_match($re, $value)) {
            self::fail('ongeldige starttijd');
        }
        try {
            $dt = new DateTimeImmutable($value, new DateTimeZone('UTC'));
        } catch (Exception) {
            self::fail('ongeldige starttijd');
        }
        $errors = DateTimeImmutable::getLastErrors();
        if ($errors !== false && ($errors['warning_count'] > 0 || $errors['error_count'] > 0)) {
            self::fail('ongeldige starttijd');
        }
        return $dt->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s');
    }
}
