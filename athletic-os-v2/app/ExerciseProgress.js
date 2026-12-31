'use client'
import { useState, useEffect, useMemo } from 'react'
import { getSessions } from './db'
import { Button, Card, Chip, ChipRow, Section, Segmented, Skeleton, ScreenHeader, Icon } from './ui'
import { TrendChart } from './ui/TrendChart'
import { intervalHistory } from './intervals.mjs'
import { E1RM_MAX_REPS, METRICS, fmtNum, liftHistory, liftStatus, metricPoints, metricsFor, repBests, setText, topSet } from './progress.mjs'

const DAY = 86400000
const RANGES = [{ key:'90', label:'3 months' }, { key:'365', label:'1 year' }, { key:'all', label:'All time' }]
const LOG_PAGE = 10
const stack = (gap) => ({ display:'flex', flexDirection:'column', gap })
const day = (d) => {
  const date = new Date(d)
  return date.toLocaleDateString(undefined, { month:'short', day:'numeric', ...(date.getFullYear() !== new Date().getFullYear() ? { year:'numeric' } : {}) })
}

// What the line did across the range, in words. A dip is stated against the best, not as a loss.
function trendSummary(points, unit) {
  if (points.length < 2) return 'One more session starts your trend'
  const first = points[0], last = points[points.length - 1]
  const best = points.reduce((b, p) => p.value > b.value ? p : b)
  const amount = (n) => `${n.toLocaleString()} ${unit === 'reps' && n === 1 ? 'rep' : unit}`
  const diff = Math.round(last.value) - Math.round(first.value)
  if (diff > 0) return `Up ${amount(diff)} since ${day(first.t)}`
  if (Math.round(best.value) > Math.round(last.value)) return `Best in this range: ${amount(Math.round(best.value))} on ${day(best.t)}`
  return `Level since ${day(first.t)}`
}

export default function ExerciseProgress({ userId, exerciseName, exerciseId, onBack }) {
  const [sessions, setSessions] = useState(null)
  const [failed, setFailed] = useState(false)
  const [range, setRange] = useState(null)
  const [metric, setMetric] = useState(null)
  const [showAll, setShowAll] = useState(false)

  const load = () => {
    setFailed(false)
    getSessions(userId).then(setSessions).catch(() => setFailed(true))
  }
  useEffect(load, [userId])

  const history = useMemo(() => liftHistory(sessions, exerciseId, exerciseName), [sessions, exerciseId, exerciseName])
  const rounds = useMemo(() => intervalHistory(sessions, exerciseId, exerciseName), [sessions, exerciseId, exerciseName])
  const count = history.length || rounds.length
  const metrics = metricsFor(history)
  const activeMetric = metrics.includes(metric) ? metric : metrics[0]

  const since = (key) => key === 'all' ? 0 : Date.now() - Number(key) * DAY
  const inRange = (key) => history.filter(h => new Date(h.date).getTime() >= since(key))
  // Open on the shortest range with a line to draw. No range choice if everything fits in three months.
  const activeRange = range || RANGES.find(r => inRange(r.key).length >= 2)?.key || 'all'
  const showRanges = history.length > 0 && inRange('90').length < history.length
  const points = useMemo(() => activeMetric ? metricPoints(inRange(activeRange), activeMetric) : [], [history, activeMetric, activeRange])

  const best = topSet(history.map(h => h.top))
  const bestDate = best && history.find(h => h.top === best)?.date
  const bestE = metrics.includes('e1rm') ? Math.round(Math.max(...history.map(h => h.e1rm || 0))) : 0
  const status = liftStatus(history)
  const records = repBests(history)
  const log = history.slice().reverse()
  const shown = showAll ? log : log.slice(0, LOG_PAGE)

  return (
    <>
      <ScreenHeader title={exerciseName} subtitle={count ? `${count} session${count !== 1 ? 's' : ''} logged` : null} onBack={onBack} />
      <div style={{ padding:'0 var(--edge)', ...stack(28) }}>
        {!sessions && !failed && <Skeleton lines={5} label="Loading progress" />}
        {failed && (
          <Card style={stack(10)} role="alert">
            <h2 className="t-headline">Your history didn't load</h2>
            <p className="t-subhead c-2">Check your connection and try again.</p>
            <Button size="md" variant="secondary" onClick={load} style={{ alignSelf:'flex-start' }}>Try again</Button>
          </Card>
        )}
        {sessions && !failed && !count && (
          <Card style={stack(6)}>
            <h2 className="t-headline">Nothing logged yet</h2>
            <p className="t-subhead c-2">Log this lift in a session and your progress shows up here.</p>
          </Card>
        )}

        {/* Bike and row intervals: what was done each time. There is no top set to chart. */}
        {!history.length && rounds.length > 0 && (
          <Section title="Every session">
            <Card style={{ padding:'4px 20px' }}>
              {rounds.map((r, i) => (
                <div key={r.date + i} style={{ padding:'12px 0', borderTop: i ? '1px solid var(--c-line)' : 'none', ...stack(4) }}>
                  <div style={{ display:'flex', justifyContent:'space-between', alignItems:'baseline', gap:12 }}>
                    <span className="t-callout t-num" style={{ fontWeight:600 }}>{r.text}</span>
                    <span className="t-footnote c-2" style={{ fontWeight:400 }}>{day(r.date)}</span>
                  </div>
                  {r.details && <span className="t-footnote c-2 t-num" style={{ fontWeight:400 }}>{r.details}</span>}
                </div>
              ))}
            </Card>
          </Section>
        )}

        {best && (
          <Card tone="inverse" style={stack(6)}>
            <span className="t-footnote" style={{ color:'var(--c-accent)', textTransform:'uppercase', letterSpacing:'0.06em' }}>All-time best</span>
            <span className="t-display" style={{ color:'#F2EDE4' }}>{setText(best)}</span>
            <span className="t-subhead" style={{ color:'#B8B3A9' }}>{day(bestDate)}{bestE ? ` · Estimated max ${bestE} lb` : ''}</span>
            {status?.kind === 'up' && (
              <span className="t-subhead" style={{ color:'#F2EDE4', display:'inline-flex', alignItems:'center', gap:6, marginTop:6 }}>
                <Icon name="trendUp" size={16} strokeWidth={2} />New best last session
              </span>
            )}
          </Card>
        )}

        {history.length > 0 && (
          <Section title="Trend">
            <div style={stack(12)}>
              {showRanges && <Segmented label="Time range" options={RANGES} value={activeRange} onChange={setRange} />}
              <ChipRow>
                {metrics.map(m => <Chip key={m} small selected={m === activeMetric} onClick={() => setMetric(m)}>{METRICS[m].label}</Chip>)}
              </ChipRow>
              <Card style={{ padding:'18px 16px 12px' }}>
                {points.length
                  ? <TrendChart points={points} unit={METRICS[activeMetric].unit} label={METRICS[activeMetric].label} summary={trendSummary(points, METRICS[activeMetric].unit)} />
                  : <p className="t-subhead c-2">Nothing to chart in this range. Try a longer one.</p>}
              </Card>
              {activeMetric === 'e1rm' && <p className="t-footnote c-2" style={{ fontWeight:400, padding:'0 4px' }}>The most you could likely lift once, worked out from sets of {E1RM_MAX_REPS} reps or fewer.</p>}
            </div>
          </Section>
        )}

        {records.length > 1 && (
          <Section title="All-time bests by reps">
            <Card style={{ padding:'4px 20px' }}>
              {records.map((r, i) => (
                <div key={r.reps} style={{ display:'grid', gridTemplateColumns:'76px 1fr auto', alignItems:'baseline', gap:12, padding:'12px 0', borderTop: i ? '1px solid var(--c-line)' : 'none' }}>
                  <span className="t-subhead c-2 t-num">{r.reps} rep{r.reps !== 1 ? 's' : ''}</span>
                  <span className="t-callout t-num" style={{ fontWeight:600 }}>{r.weight > 0 ? `${fmtNum(r.weight)} lb` : 'Bodyweight'}</span>
                  <span className="t-footnote c-2" style={{ fontWeight:400 }}>{day(r.date)}</span>
                </div>
              ))}
            </Card>
          </Section>
        )}

        {log.length > 0 && (
          <Section title="Every session">
            <div style={stack(10)}>
              <Card style={{ padding:'4px 20px' }}>
                {shown.map((h, i) => (
                  <div key={h.date + i} style={{ padding:'12px 0', borderTop: i ? '1px solid var(--c-line)' : 'none', ...stack(4) }}>
                    <div style={{ display:'flex', justifyContent:'space-between', alignItems:'baseline', gap:12 }}>
                      <span className="t-callout t-num" style={{ fontWeight:600 }}>{setText(h.top)}</span>
                      <span className="t-footnote c-2" style={{ fontWeight:400 }}>{day(h.date)}</span>
                    </div>
                    {h.record && <span className="t-footnote" style={{ color:'var(--c-done)', fontWeight:600 }}>{h.record.note}{h.record.set.weight !== h.weight ? ` (${setText(h.record.set)})` : ''}</span>}
                    <span className="t-footnote c-2 t-num" style={{ fontWeight:400 }}>
                      {h.sets.map(s => `${s.weight > 0 ? `${fmtNum(s.weight)} × ${s.reps}` : setText(s)}${s.rpe ? ` @ RPE ${s.rpe}` : ''}`).join(', ')}
                    </span>
                    {(metrics.includes('e1rm') || h.volume > 0) && (
                      <span className="t-footnote c-2 t-num" style={{ fontWeight:400 }}>
                        {[metrics.includes('e1rm') && h.e1rm && `Est. max ${Math.round(h.e1rm)} lb`, h.volume > 0 && `Volume ${Math.round(h.volume).toLocaleString()} lb`].filter(Boolean).join(' · ')}
                      </span>
                    )}
                  </div>
                ))}
              </Card>
              {log.length > shown.length && <Button variant="quiet" full onClick={() => setShowAll(true)}>Show all {log.length} sessions</Button>}
            </div>
          </Section>
        )}
      </div>
    </>
  )
}
