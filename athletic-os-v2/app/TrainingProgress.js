'use client'
import { useState, useEffect, useMemo } from 'react'
import { getSessions } from './db'
import { matchExercise } from './programImport'
import { Button, Card, Section, Segmented, Skeleton, ScreenHeader, Icon } from './ui'
import { WeekBars } from './ui/WeekBars'
import { averageWeeks, fmtNum, liftHistory, liftStanding, setText, trainingWeeks } from './progress.mjs'

const RANGES = [{ key:'4', label:'4 weeks' }, { key:'12', label:'12 weeks' }, { key:'26', label:'6 months' }]
const MUSCLES = ['Legs', 'Chest', 'Back', 'Shoulders', 'Biceps', 'Triceps', 'Core']   // always listed, so gaps show
const EXTRAS = ['Full Body', 'Other']                                                    // only when trained
const LIST_MAX = 5
const stack = (gap) => ({ display:'flex', flexDirection:'column', gap })
const day = (d) => new Date(d).toLocaleDateString(undefined, { month:'short', day:'numeric' })
const nameKey = (n) => (n || '').trim().toLowerCase()
const oneDecimal = (n) => fmtNum(Math.round(n * 10) / 10)

function LiftGroup({ title, hint, lifts, onOpen }) {
  const [all, setAll] = useState(false)
  if (!lifts.length) return null
  return (
    <div style={stack(8)}>
      <div style={{ padding:'0 4px' }}>
        <h3 className="t-callout" style={{ fontWeight:600 }}>{title}</h3>
        <p className="t-footnote c-2" style={{ fontWeight:400 }}>{hint}</p>
      </div>
      <Card style={{ padding:'4px 20px' }}>
        {(all ? lifts : lifts.slice(0, LIST_MAX)).map((l, i) => (
          <button key={l.name} onClick={() => onOpen(l.name, l.exerciseId)}
            style={{ width:'100%', minHeight:56, display:'flex', alignItems:'center', gap:12, padding:'12px 0', border:'none', background:'none', textAlign:'left', color:'var(--c-text)', borderTop: i ? '1px solid var(--c-line)' : 'none' }}>
            <span style={{ flex:1, minWidth:0, ...stack(2) }}>
              <span className="t-callout" style={{ fontWeight:600, overflowWrap:'anywhere' }}>{l.name}</span>
              <span className="t-footnote c-2 t-num" style={{ fontWeight:400 }}>
                {l.kind === 'climbing' ? `${setText(l.set)} on ${day(l.date)}`
                  : l.kind === 'stalled' ? `Best ${setText(l.set)} · ${l.since} sessions since a new best`
                  : `Best ${setText(l.set)}`}
              </span>
            </span>
            {l.kind === 'climbing' && (
              <span className="t-footnote t-num" style={{ display:'inline-flex', alignItems:'center', gap:4, color:'var(--c-done)', fontWeight:600, flexShrink:0 }}>
                <Icon name="trendUp" size={16} strokeWidth={2} />{l.label}
              </span>
            )}
            <Icon name="chevronRight" size={18} style={{ color:'var(--c-text-3)', flexShrink:0 }} />
          </button>
        ))}
      </Card>
      {!all && lifts.length > LIST_MAX && <Button variant="quiet" full onClick={() => setAll(true)}>Show all {lifts.length}</Button>}
    </div>
  )
}

export default function TrainingProgress({ userId, preloadedSessions, programs, onBack, onViewExercise }) {
  const [sessions, setSessions] = useState(preloadedSessions?.length ? preloadedSessions : null)
  const [failed, setFailed] = useState(false)
  const [range, setRange] = useState('12')

  const load = () => {
    setFailed(false)
    getSessions(userId).then(setSessions).catch(() => setFailed(true))
  }
  useEffect(() => { if (!sessions) load() }, [userId])

  // Logged sets don't carry a muscle group: use the program's, else work it out from the name
  const groupOf = useMemo(() => {
    const known = new Map()
    ;(programs || []).forEach(p => (p.phases || []).forEach(ph => (ph.workouts || []).forEach(w => (w.exercises || []).forEach(ex => {
      if (ex.group && ex.group !== 'Other') known.set(nameKey(ex.name), ex.group)
    }))))
    return (ex) => {
      const key = nameKey(ex.name)
      if (!known.has(key)) known.set(key, matchExercise(ex.name).group)
      return known.get(key)
    }
  }, [programs])

  const weeks = useMemo(() => trainingWeeks(sessions, Number(range), groupOf), [sessions, range, groupOf])
  const full = averageWeeks(weeks, sessions)
  const firstWeek = full[0] === weeks[weeks.length - 1]
  const thisWeek = weeks[weeks.length - 1]
  const average = (pick) => full.length ? full.reduce((a, w) => a + pick(w), 0) / full.length : 0

  const muscles = [...MUSCLES, ...EXTRAS]
    .map(name => ({ name, avg:average(w => w.sets[name] || 0), now:thisWeek.sets[name] || 0 }))
    .filter(m => MUSCLES.includes(m.name) || m.avg || m.now)
  const most = Math.max(1, ...muscles.map(m => m.avg))

  const lifts = useMemo(() => {
    const seen = new Map()
    ;(sessions || []).forEach(s => s.exercises.forEach(ex => { const k = nameKey(ex.name); if (k && !seen.has(k)) seen.set(k, ex) }))
    return [...seen.values()].flatMap(ex => {
      const standing = liftStanding(liftHistory(sessions, null, ex.name))
      return standing ? [{ name:ex.name, exerciseId:ex.exerciseId, ...standing }] : []
    })
  }, [sessions])
  const of = (kind) => lifts.filter(l => l.kind === kind)
  const climbing = of('climbing').sort((a, b) => new Date(b.date) - new Date(a.date))
  const stalled = of('stalled').sort((a, b) => b.since - a.since)

  const ready = sessions && !failed
  return (
    <>
      <ScreenHeader title="Progress" subtitle="Your training across every program" onBack={onBack} />
      <div style={{ padding:'0 var(--edge)', ...stack(28) }}>
        {!sessions && !failed && <Skeleton lines={6} label="Loading your progress" />}
        {failed && (
          <Card style={stack(10)} role="alert">
            <h2 className="t-headline">Your history didn't load</h2>
            <p className="t-subhead c-2">Check your connection and try again.</p>
            <Button size="md" variant="secondary" onClick={load} style={{ alignSelf:'flex-start' }}>Try again</Button>
          </Card>
        )}
        {ready && !sessions.length && (
          <Card style={stack(6)}>
            <h2 className="t-headline">Nothing logged yet</h2>
            <p className="t-subhead c-2">Finish a workout and your progress starts here.</p>
          </Card>
        )}

        {ready && sessions.length > 0 && (
          <>
            <Segmented label="Time range" options={RANGES} value={range} onChange={setRange} />

            <Section title="Sessions">
              <Card style={{ padding:'18px 16px 12px' }}>
                <WeekBars weeks={weeks} headline={oneDecimal(average(w => w.sessions))} unit={firstWeek ? 'this week' : 'a week'}
                  summary={firstWeek ? 'Your first week' : `Average of ${full.length} full week${full.length !== 1 ? 's' : ''} · ${thisWeek.sessions} so far this week`} />
              </Card>
            </Section>

            <Section title="Hard sets by muscle group">
              <div style={stack(10)}>
                <Card style={{ padding:'8px 20px' }}>
                  {muscles.map(m => (
                    <div key={m.name} style={{ padding:'10px 0', ...stack(6) }}>
                      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'baseline', gap:12 }}>
                        <span className="t-subhead">{m.name}</span>
                        <span className="t-footnote c-2 t-num" style={{ fontWeight:400 }}>
                          <span className="t-callout" style={{ color:'var(--c-text)', fontWeight:600 }}>{oneDecimal(m.avg)}</span> {firstWeek ? 'this week' : `a week · ${m.now} this week`}
                        </span>
                      </div>
                      <div aria-hidden="true" style={{ height:8, borderRadius:4, background:'var(--c-muted)' }}>
                        {m.avg > 0 && <div style={{ height:8, width:`${m.avg / most * 100}%`, minWidth:4, borderRadius:4, background:'var(--c-accent-text)' }} />}
                      </div>
                    </div>
                  ))}
                </Card>
                <p className="t-footnote c-2" style={{ fontWeight:400, padding:'0 4px' }}>Each lift counts toward its main muscle group. Lighter warmup sets and sets rated under RPE 6 are left out, and so is cardio.</p>
              </div>
            </Section>

            <Section title="Your lifts">
              {lifts.length ? (
                <div style={stack(20)}>
                  <LiftGroup title="Climbing" hint="A new best for its rep range in the last 3 weeks" lifts={climbing} onOpen={onViewExercise} />
                  <LiftGroup title="Stalled" hint="At least 3 weeks and 3 sessions without a new best" lifts={stalled} onOpen={onViewExercise} />
                  <LiftGroup title="Steady" hint="Too soon to call either way" lifts={of('steady')} onOpen={onViewExercise} />
                </div>
              ) : (
                <Card><p className="t-subhead c-2">Lifts show up here once you've logged them 3 times, with one in the last 6 weeks.</p></Card>
              )}
            </Section>
          </>
        )}
      </div>
    </>
  )
}
