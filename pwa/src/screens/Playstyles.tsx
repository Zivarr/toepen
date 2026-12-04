import { useEffect, useState } from 'preact/hooks'
import { getCachedPlaystyles, getGroup } from '../storage/repo'
import { loadPlaystyles } from '../sync/playstyles'
import { formatPct, formatRatio, joinNames, topNames, type PlayerStyle, type PlaystylesResponse } from '../stats/playstyles'
import { formatDay } from '../util/format'
import { PlaystyleMap } from '../components/PlaystyleMap'
import type { CachedGroup, GroupKey } from '../types'

export function Playstyles({ groupKey }: { groupKey: string }) {
  const key = groupKey as GroupKey
  const [group, setGroup] = useState<CachedGroup | null | undefined>(undefined)
  const [data, setData] = useState<PlaystylesResponse | null>(null)
  const [failed, setFailed] = useState(false)
  const [gone, setGone] = useState(false)
  const [open, setOpen] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    void (async () => {
      const g = (await getGroup(key)) ?? null
      if (!alive) return
      setGroup(g)
      if (!g || g.kind !== 'server' || g.serverId === undefined) return
      const cached = await getCachedPlaystyles(key)
      if (alive && cached) setData(cached)
      const r = await loadPlaystyles(key, g.serverId, true)
      if (!alive) return
      if (r.kind === 'fresh' || r.kind === 'cached') setData(r.data)
      else if (r.kind === 'gone') {
        setData(null)
        setGone(true)
      } else if (!cached) setFailed(true)
    })()
    return () => {
      alive = false
    }
  }, [key])

  if (group === undefined) return <main class="screen" />
  if (group === null || group.kind !== 'server' || gone)
    return (
      <main class="screen">
        <p>Groep niet gevonden.</p>
        <a href="#/">Terug naar groepen</a>
      </main>
    )

  return (
    <main class="screen">
      <p>
        <a class="back" href={`#/g/${key}`}>
          ‹ {group.name}
        </a>
      </p>
      <h1>Speelstijlen</h1>
      {data === null ? (
        failed ? <p>Geen verbinding. Probeer het later opnieuw.</p> : <p class="muted">Laden…</p>
      ) : data.games === 0 ? (
        <p>Nog geen partijen met speelverloop. Vanaf de volgende partij komt hier meer te staan.</p>
      ) : (
        <Content data={data} open={open} setOpen={setOpen} />
      )}
    </main>
  )
}

function Content({ data, open, setOpen }: { data: PlaystylesResponse; open: string | null; setOpen: (n: string | null) => void }) {
  const ps = data.players
  const since = data.first_game_at ? formatDay(Date.parse(data.first_game_at)) : '—'
  return (
    <>
      <p class="muted" data-testid="ps-sub">
        {data.games} {data.games === 1 ? 'partij' : 'partijen'} sinds {since} · bijgewerkt tot vrijdag {formatDay(Date.parse(data.cutoff))} 14:00
      </p>
      <p class="ps-lead" data-testid="ps-lead">
        <b>{joinNames(topNames(ps, 'klops_per_round'))}</b> klopt het vaakst, <b>{joinNames(topNames(ps, 'fold_rate'))}</b> past
        het vaakst, en de klops van <b>{joinNames(topNames(ps, 'klop_success', 3))}</b> slagen het best.
      </p>
      <h2>Speelstijlkaart</h2>
      <PlaystyleMap players={ps} />
      <h2>Per speler</h2>
      {ps.map((p) => (
        <PlayerCard key={p.name} p={p} isOpen={open === p.name} toggle={() => setOpen(open === p.name ? null : p.name)} />
      ))}
      <details class="card ps-help">
        <summary>Hoe lees je dit?</summary>
        <dl>
          <dt>Klops per ronde</dt><dd>Hoe vaak iemand klopt, gedeeld door het aantal rondes dat die speler nog meedeed.</dd>
          <dt>Klop slaagt</dt><dd>Deel van de rondes waarin iemand klopte en daarna niet paste en geen strafpunten kreeg.</dd>
          <dt>Past bij klop</dt><dd>In rondes waarin iemand klopte: hoe vaak deze speler paste.</dd>
          <dt>Klops op 8+</dt><dd>Klops terwijl de speler binnen 2 punten van het maximum stond.</dd>
          <dt>Terugklops</dt><dd>Klops direct na de klop van iemand anders.</dd>
          <dt>Aanvaller</dt><dd>Klopt minstens elke 3 rondes en past minder dan 45% van de tijd.</dd>
          <dt>Wanhoopsklopper</dt><dd>Minstens de helft van de klops komt als de speler er bijna uit ligt.</dd>
          <dt>Gokker</dt><dd>Hooguit 35% van de klops slaagt.</dd>
          <dt>Scherpschutter</dt><dd>Klopt weinig (hooguit 1 op 5 rondes), maar minstens 80% van de klops slaagt.</dd>
          <dt>Voorzichtig</dt><dd>Past in minstens 70% van de rondes waarin geklopt wordt.</dd>
          <dt>Allrounder</dt><dd>Geen van de bovenstaande stijlen valt op.</dd>
        </dl>
        <p class="muted">
          Een stijl vraagt minstens 10 rondes; de stijlen over kloppen ook minstens 3 klops. Alleen partijen met speelverloop
          tellen mee. Met weinig partijen kan één goede of slechte dag het beeld nog flink veranderen.
        </p>
      </details>
    </>
  )
}

function PlayerCard({ p, isOpen, toggle }: { p: PlayerStyle; isOpen: boolean; toggle: () => void }) {
  const extra: [string, string][] = [
    ["Anita's", String(p.anitas)],
    ['Rondes', String(p.rounds)],
    ['Klops', String(p.klops)],
    ['Klops op 8+', String(p.klops_near_out)],
    ['Terugklops', String(p.reklops)],
    ['Gem. strafpunten', formatRatio(p.avg_penalty)],
    ['Boeren', String(p.boers)],
  ]
  return (
    <button type="button" class="card ps-card" aria-expanded={isOpen} onClick={toggle}>
      <span class="ps-name">{p.name}</span>
      <span class="ps-tags">
        {(p.styles.length ? p.styles : ['Te weinig data']).map((s) => (
          <span key={s} class="tag">
            {s}
          </span>
        ))}
      </span>
      <span class="ps-stats">
        <Stat label="Klops per ronde" value={formatRatio(p.klops_per_round)} />
        <Stat label="Klop slaagt" value={formatPct(p.klop_success)} />
        <Stat label="Past bij klop" value={formatPct(p.fold_rate)} />
        <Stat label="Gewonnen" value={`${p.wins} van ${p.games}`} />
      </span>
      {isOpen && (
        <span class="ps-extra">
          {extra.map(([l, v]) => (
            <Stat key={l} label={l} value={v} small />
          ))}
        </span>
      )}
    </button>
  )
}

function Stat({ label, value, small }: { label: string; value: string; small?: boolean }) {
  return (
    <span class={small ? 'ps-stat small' : 'ps-stat'}>
      <span class="ps-stat-label">{label}</span>
      <span class="ps-stat-value">{value}</span>
    </span>
  )
}
