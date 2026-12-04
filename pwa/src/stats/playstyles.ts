/** One player's row from GET /groups/{id}/playstyles. Ratios are null when nothing to divide by. */
export interface PlayerStyle {
  name: string
  games: number
  wins: number
  anitas: number
  rounds: number
  klops: number
  klops_per_round: number | null
  klop_rounds: number
  klop_succeeded: number
  klop_success: number | null
  klops_near_out: number
  reklops: number
  rounds_with_klop: number
  folded_on_klop: number
  fold_rate: number | null
  avg_penalty: number | null
  boers: number
  /** Empty when the player has too few rounds for a style. */
  styles: string[]
}

export interface PlaystylesResponse {
  /** UTC instant of the Friday 14:00 (Amsterdam) the snapshot runs up to. */
  cutoff: string
  games: number
  /** Included games from the week before the cut-off. */
  new_games: number
  first_game_at: string | null
  last_game_at: string | null
  players: PlayerStyle[]
}

export interface Box {
  x0: number
  x1: number
  y0: number
  y1: number
}

export type Anchor = 'start' | 'end' | 'middle'

/** Names of everyone sharing the highest non-null value, among players with at least `minKlopRounds` klop rounds. */
export function topNames(
  players: PlayerStyle[],
  field: 'klops_per_round' | 'fold_rate' | 'klop_success',
  minKlopRounds = 0,
): string[] {
  const eligible = players.filter((p) => p[field] !== null && p.klop_rounds >= minKlopRounds)
  if (eligible.length === 0) return []
  const max = Math.max(...eligible.map((p) => p[field] as number))
  return eligible.filter((p) => p[field] === max).map((p) => p.name)
}

export function joinNames(names: string[]): string {
  if (names.length === 0) return '—'
  if (names.length === 1) return names[0]
  return `${names.slice(0, -1).join(', ')} en ${names[names.length - 1]}`
}

export function shouldShowNotice(resp: PlaystylesResponse | null, seenCutoff: string | undefined): boolean {
  if (!resp || resp.games === 0 || resp.new_games === 0) return false
  return seenCutoff === undefined || seenCutoff < resp.cutoff
}

const SPOTS: [number, number, Anchor][] = [
  [10, 4, 'start'], [-10, 4, 'end'], [10, -10, 'start'], [-10, -10, 'end'],
  [10, 18, 'start'], [-10, 18, 'end'], [0, -12, 'middle'], [0, 22, 'middle'],
]
const LABEL_HEIGHT = 12
const DOT_RADIUS = 7

/**
 * Picks a spot for each dot's label: the first one inside the bounds that hits no placed label, dot or obstacle;
 * else the first one inside the bounds; else the first spot.
 */
export function placeLabels(
  points: { x: number; y: number; w: number }[],
  bounds: { left: number; right: number; top: number; bottom: number },
  obstacles: Box[] = [],
): { dx: number; dy: number; anchor: Anchor }[] {
  const placed: Box[] = [
    ...obstacles,
    ...points.map((p) => ({ x0: p.x - DOT_RADIUS, x1: p.x + DOT_RADIUS, y0: p.y - DOT_RADIUS, y1: p.y + DOT_RADIUS })),
  ]
  const hits = (a: Box) => placed.some((b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0)
  const inside = (b: Box) => b.x0 >= bounds.left && b.x1 <= bounds.right && b.y0 >= bounds.top && b.y1 <= bounds.bottom
  return points.map((p) => {
    const box = ([dx, dy, a]: [number, number, Anchor]): Box => {
      const left = a === 'start' ? p.x + dx : a === 'end' ? p.x + dx - p.w : p.x - p.w / 2
      return { x0: left, x1: left + p.w, y0: p.y + dy - LABEL_HEIGHT + 2, y1: p.y + dy + 2 }
    }
    const spot =
      SPOTS.find((s) => inside(box(s)) && !hits(box(s))) ?? SPOTS.find((s) => inside(box(s))) ?? SPOTS[0]
    placed.push(box(spot))
    return { dx: spot[0], dy: spot[1], anchor: spot[2] }
  })
}

export function formatPct(v: number | null): string {
  return v === null ? '–' : `${Math.round(v * 100)}%`
}

export function formatRatio(v: number | null): string {
  return v === null ? '–' : v.toFixed(2).replace('.', ',')
}
