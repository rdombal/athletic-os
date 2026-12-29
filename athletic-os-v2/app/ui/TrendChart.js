'use client'
import { useState, useEffect, useRef } from 'react'
import { fmtNum, niceTicks } from '../progress.mjs'

const H = 180, TOP = 12, BOTTOM = 26, RIGHT = 14
const shortDate = (t, year) => new Date(t).toLocaleDateString(undefined, { month:'short', day:'numeric', ...(year ? { year:'numeric' } : {}) })

// One line over time. The value above the chart follows your finger, mouse or arrow keys.
// points: [{ t, value }] oldest first · summary: shown when nothing is being inspected
export function TrendChart({ points, unit, label, summary }) {
  const box = useRef(null)
  const [width, setWidth] = useState(0)
  const [picked, setPicked] = useState(null)
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(box.current)
    return () => ro.disconnect()
  }, [])
  useEffect(() => setPicked(null), [points])

  const fmt = (v) => Math.abs(v) >= 1000 ? Math.round(v).toLocaleString() : fmtNum(unit === 'lb' && label === 'Est. max' ? Math.round(v) : v)
  const values = points.map(p => p.value)
  const ticks = niceTicks(Math.min(...values), Math.max(...values))
  const lo = ticks[0], hi = ticks[ticks.length - 1]
  const axis = (v) => v >= 1000 ? `${fmtNum(Math.round(v / 100) / 10)}k` : String(v)
  const left = Math.max(...ticks.map(v => axis(v).length)) * 7 + 12
  const t0 = points[0].t, t1 = points[points.length - 1].t
  const x = (t) => t1 === t0 ? (left + width - RIGHT) / 2 : left + (t - t0) / (t1 - t0) * (width - RIGHT - left)
  const y = (v) => TOP + (hi - v) / (hi - lo) * (H - TOP - BOTTOM)

  const lastIdx = points.length - 1
  const idx = Math.min(picked ?? lastIdx, lastIdx)
  const cur = points[idx]
  const pickAt = (e) => {
    const px = e.clientX - box.current.getBoundingClientRect().left
    setPicked(points.reduce((b, p, i) => Math.abs(x(p.t) - px) < Math.abs(x(points[b].t) - px) ? i : b, 0))
  }
  const onKey = (e) => {
    const to = { ArrowLeft:idx - 1, ArrowRight:idx + 1, Home:0, End:lastIdx }[e.key]
    if (to === undefined) return
    e.preventDefault()
    setPicked(Math.max(0, Math.min(lastIdx, to)))
  }
  const longSpan = new Date(t0).getFullYear() !== new Date(t1).getFullYear()

  return (
    <div>
      <div style={{ minHeight:62 }}>
        <div className="t-title1">{fmt(cur.value)} <span className="t-subhead c-2" style={{ letterSpacing:0 }}>{unit}</span></div>
        <div className="t-footnote c-2" style={{ fontWeight:400, marginTop:2 }}>
          {picked === null ? summary : shortDate(cur.t, longSpan)}
        </div>
      </div>
      <div ref={box} role="slider" tabIndex={0} aria-label={`${label} over time`} aria-valuemin={0} aria-valuemax={lastIdx} aria-valuenow={idx}
        aria-valuetext={`${fmt(cur.value)} ${unit}, ${shortDate(cur.t, true)}`}
        onPointerDown={pickAt} onPointerMove={pickAt} onPointerLeave={() => setPicked(null)} onPointerCancel={() => setPicked(null)}
        onKeyDown={onKey} onBlur={() => setPicked(null)}
        style={{ height:H, marginTop:8, touchAction:'pan-y', cursor:'crosshair', borderRadius:8 }}>
        {width > 0 && (
          <svg width={width} height={H} aria-hidden="true" style={{ display:'block' }}>
            {ticks.map(v => (
              <g key={v}>
                <line x1={left} x2={width} y1={y(v)} y2={y(v)} stroke="var(--c-line)" />
                <text x={left - 8} y={y(v) + 4} textAnchor="end" fontSize="12" fill="var(--c-text-2)" className="t-num">{axis(v)}</text>
              </g>
            ))}
            {picked !== null && <line x1={x(cur.t)} x2={x(cur.t)} y1={TOP} y2={H - BOTTOM} stroke="var(--c-text-3)" />}
            <polyline points={points.map(p => `${x(p.t)},${y(p.value)}`).join(' ')} fill="none" stroke="var(--c-accent-text)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
            {points.length <= 16 && points.map((p, i) => <circle key={i} cx={x(p.t)} cy={y(p.value)} r="3" fill="var(--c-accent-text)" />)}
            <circle cx={x(cur.t)} cy={y(cur.value)} r="5.5" fill="var(--c-accent-text)" stroke="var(--c-card)" strokeWidth="2" />
            {t1 === t0
              ? <text x={x(t0)} y={H - 6} textAnchor="middle" fontSize="12" fill="var(--c-text-2)">{shortDate(t0)}</text>
              : <>
                  <text x={left} y={H - 6} fontSize="12" fill="var(--c-text-2)">{shortDate(t0, longSpan)}</text>
                  <text x={width} y={H - 6} textAnchor="end" fontSize="12" fill="var(--c-text-2)">{shortDate(t1, longSpan)}</text>
                </>}
          </svg>
        )}
      </div>
    </div>
  )
}
