import { useEffect, useRef, useState } from 'preact/hooks'
import { placeLabels, type Box, type PlayerStyle } from '../stats/playstyles'

const FONT = '12px system-ui, sans-serif'
let canvas: HTMLCanvasElement | null = null

/** Label width in px; falls back to an estimate where canvas text measuring isn't available (tests). */
function textWidth(text: string): number {
  canvas ??= document.createElement('canvas')
  const ctx = canvas.getContext?.('2d')
  if (!ctx) return text.length * 7
  ctx.font = FONT
  return ctx.measureText(text).width
}

const M = { top: 12, right: 12, bottom: 40, left: 44 }

/** Scatter of klops per round (x) against fold rate when someone klopt (y), one dot per player. */
export function PlaystyleMap({ players }: { players: PlayerStyle[] }) {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => {
      const cs = getComputedStyle(el)
      setW(Math.max(0, el.clientWidth - parseFloat(cs.paddingLeft || '0') - parseFloat(cs.paddingRight || '0')))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const pts = players.filter((p) => p.klops_per_round !== null && p.fold_rate !== null)
  const h = Math.max(280, Math.min(420, w * 0.6))
  const maxX = Math.max(0.5, Math.ceil(Math.max(0, ...pts.map((p) => p.klops_per_round as number)) * 1.15 * 10) / 10)
  const x = (v: number) => M.left + (v / maxX) * (w - M.left - M.right)
  const y = (v: number) => h - M.bottom - v * (h - M.top - M.bottom)
  const xTicks = Array.from({ length: Math.round(maxX / 0.1) + 1 }, (_, i) => i * 0.1).filter(
    (_, i, all) => all.length <= 6 || i % 2 === 0,
  )
  const avg = (f: (p: PlayerStyle) => number) => pts.reduce((s, p) => s + f(p), 0) / pts.length

  const corners: { label: string; x: number; y: number; anchor: 'start' | 'end' }[] = [
    { label: 'voorzichtig', x: M.left + 6, y: M.top + 14, anchor: 'start' },
    { label: 'klopt veel, haakt snel af', x: w - M.right - 6, y: M.top + 14, anchor: 'end' },
    { label: 'taai, wacht af', x: M.left + 6, y: h - M.bottom - 8, anchor: 'start' },
    { label: 'aanvallend', x: w - M.right - 6, y: h - M.bottom - 8, anchor: 'end' },
  ]
  const cornerBoxes: Box[] = corners.map((c) => {
    const tw = textWidth(c.label)
    const x0 = c.anchor === 'start' ? c.x : c.x - tw
    return { x0, x1: x0 + tw, y0: c.y - 10, y1: c.y + 2 }
  })
  const dots = pts.map((p) => ({ x: x(p.klops_per_round as number), y: y(p.fold_rate as number), w: textWidth(p.name) }))
  const labels = w > 0 ? placeLabels(dots, { left: M.left, right: w - M.right, top: M.top, bottom: h - M.bottom }, cornerBoxes) : []

  return (
    <div class="card ps-map" ref={ref}>
      {w > 0 && (
        <svg
          width={w}
          height={h}
          viewBox={`0 0 ${w} ${h}`}
          role="img"
          aria-label="Speelstijlkaart: klops per ronde tegen hoe vaak spelers passen als er geklopt wordt"
        >
          {xTicks.map((t) => (
            <g key={`x${t}`}>
              <line class="ps-grid" x1={x(t)} x2={x(t)} y1={M.top} y2={h - M.bottom} />
              <text class="ps-tick" x={x(t)} y={h - M.bottom + 16} text-anchor="middle">
                {t.toFixed(1).replace('.', ',')}
              </text>
            </g>
          ))}
          {[0, 0.25, 0.5, 0.75, 1].map((t) => (
            <g key={`y${t}`}>
              <line class="ps-grid" x1={M.left} x2={w - M.right} y1={y(t)} y2={y(t)} />
              <text class="ps-tick" x={M.left - 6} y={y(t) + 4} text-anchor="end">
                {Math.round(t * 100)}%
              </text>
            </g>
          ))}
          <text class="ps-tick" x={(M.left + w - M.right) / 2} y={h - 6} text-anchor="middle">
            Klops per ronde →
          </text>
          {pts.length > 0 && (
            <>
              <line class="ps-avg" x1={x(avg((p) => p.klops_per_round as number))} x2={x(avg((p) => p.klops_per_round as number))} y1={M.top} y2={h - M.bottom} />
              <line class="ps-avg" x1={M.left} x2={w - M.right} y1={y(avg((p) => p.fold_rate as number))} y2={y(avg((p) => p.fold_rate as number))} />
            </>
          )}
          {corners.map((c) => (
            <text key={c.label} class="ps-corner" x={c.x} y={c.y} text-anchor={c.anchor}>
              {c.label}
            </text>
          ))}
          {pts.map((p, i) => (
            <g key={p.name} transform={`translate(${dots[i].x},${dots[i].y})`}>
              <circle class="ps-dot" r={7} />
              <text class="ps-label" x={labels[i]?.dx ?? 10} y={labels[i]?.dy ?? 4} text-anchor={labels[i]?.anchor ?? 'start'}>
                {p.name}
              </text>
            </g>
          ))}
        </svg>
      )}
      <p class="muted ps-axis-y">Omhoog: past vaker als er geklopt wordt. Stippellijnen: groepsgemiddelde.</p>
    </div>
  )
}
