'use client'
import { useState, useEffect, useRef } from 'react'
import { niceTicks } from '../progress.mjs'

const H = 150, TOP = 10, BOTTOM = 26, LEFT = 22
const weekOf = (t) => new Date(t).toLocaleDateString(undefined, { month:'short', day:'numeric' })
const count = (n) => `${n} session${n !== 1 ? 's' : ''}`

// Sessions per week as bars; this week, still in progress, is lighter.
// The value above follows your finger, mouse or arrow keys.
// weeks: [{ start, sessions }] oldest first · headline, summary: shown when nothing is picked
export function WeekBars({ weeks, headline, unit, summary }) {
  const box = useRef(null)
  const [width, setWidth] = useState(0)
  const [picked, setPicked] = useState(null)
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(box.current)
    return () => ro.disconnect()
  }, [])
  useEffect(() => setPicked(null), [weeks])

  const lastIdx = weeks.length - 1
  const idx = Math.min(picked ?? lastIdx, lastIdx)
  const name = (i) => i === lastIdx ? 'This week so far' : `Week of ${weekOf(weeks[i].start)}`
  const ticks = niceTicks(0, Math.max(2, ...weeks.map(w => w.sessions)))
  const hi = ticks[ticks.length - 1]
  const slot = (width - LEFT) / weeks.length
  const bar = Math.min(24, slot - 3)
  const y = (v) => TOP + (1 - v / hi) * (H - TOP - BOTTOM)
  const pickAt = (e) => {
    const px = e.clientX - box.current.getBoundingClientRect().left - LEFT
    setPicked(Math.max(0, Math.min(lastIdx, Math.floor(px / slot))))
  }
  const onKey = (e) => {
    const to = { ArrowLeft:idx - 1, ArrowRight:idx + 1, Home:0, End:lastIdx }[e.key]
    if (to === undefined) return
    e.preventDefault()
    setPicked(Math.max(0, Math.min(lastIdx, to)))
  }
  // Rounded top, square on the baseline
  const shape = (i, v) => {
    const x = LEFT + slot * i + (slot - bar) / 2, r = Math.min(4, bar / 2), top = y(v), base = y(0)
    return `M${x},${base}V${top + r}Q${x},${top} ${x + r},${top}H${x + bar - r}Q${x + bar},${top} ${x + bar},${top + r}V${base}Z`
  }

  return (
    <div>
      <div style={{ minHeight:62 }}>
        <div className="t-title1">{picked === null ? headline : weeks[idx].sessions} <span className="t-subhead c-2" style={{ letterSpacing:0 }}>{picked === null ? unit : count(weeks[idx].sessions).split(' ')[1]}</span></div>
        <div className="t-footnote c-2" style={{ fontWeight:400, marginTop:2 }}>{picked === null ? summary : name(idx)}</div>
      </div>
      <div ref={box} role="slider" tabIndex={0} aria-label="Sessions per week" aria-valuemin={0} aria-valuemax={lastIdx} aria-valuenow={idx}
        aria-valuetext={`${count(weeks[idx].sessions)}, ${name(idx)}`}
        onPointerDown={pickAt} onPointerMove={pickAt} onPointerLeave={() => setPicked(null)} onPointerCancel={() => setPicked(null)}
        onKeyDown={onKey} onBlur={() => setPicked(null)}
        style={{ height:H, marginTop:8, touchAction:'pan-y', borderRadius:8 }}>
        {width > 0 && (
          <svg width={width} height={H} aria-hidden="true" style={{ display:'block' }}>
            {ticks.map(v => (
              <g key={v}>
                <line x1={LEFT} x2={width} y1={y(v)} y2={y(v)} stroke="var(--c-line)" />
                <text x={LEFT - 8} y={y(v) + 4} textAnchor="end" fontSize="12" fill="var(--c-text-2)" className="t-num">{v}</text>
              </g>
            ))}
            {picked !== null && <rect x={LEFT + slot * idx} y={TOP} width={slot} height={H - TOP - BOTTOM} fill="var(--c-muted)" />}
            {weeks.map((w, i) => w.sessions > 0 && <path key={w.start} d={shape(i, w.sessions)} fill="var(--c-accent-text)" opacity={i === lastIdx ? 0.5 : 1} />)}
            <text x={LEFT} y={H - 6} fontSize="12" fill="var(--c-text-2)">{weekOf(weeks[0].start)}</text>
            <text x={width} y={H - 6} textAnchor="end" fontSize="12" fill="var(--c-text-2)">This week</text>
          </svg>
        )}
      </div>
    </div>
  )
}
