// Progress math, kept free of UI so it can be tested on its own (npm test).
// A "set" is { weight, reps, rpe? }. Weight 0 means bodyweight.
import { isIntervalEntry } from './intervals.mjs'

export const fmtNum = (n) => (n % 1 === 0 ? String(n) : n.toFixed(1))
export const setText = (s) => s.weight > 0 ? `${fmtNum(s.weight)} lb × ${s.reps}` : `${s.reps} rep${s.reps !== 1 ? 's' : ''}`

const clean = (sets) => (sets || []).filter(s => s && s.reps > 0)
const sessionDate = (s) => s.logged_at || s.date
const max = (list) => list.reduce((a, b) => Math.max(a, b), 0)

// Estimated one-rep max (Epley). Unreliable past about 10 reps, so those sets get none.
export const E1RM_MAX_REPS = 10
export function e1rm(set) {
  if (!set || !(set.weight > 0) || !(set.reps > 0) || set.reps > E1RM_MAX_REPS) return null
  return set.reps === 1 ? set.weight : set.weight * (1 + set.reps / 30)
}

// Heaviest set; more reps breaks a tie
export function topSet(sets) {
  return clean(sets).reduce((b, s) => !b || s.weight > b.weight || (s.weight === b.weight && s.reps > b.reps) ? s : b, null)
}

export function getRepBand(reps) {
  if (!reps || reps <= 0) return null
  if (reps <= 5) return 'strength'
  if (reps <= 10) return 'moderate'
  return 'volume'
}
export const REP_BAND_LABEL = { strength:'Strength (1–5)', moderate:'Moderate (6–10)', volume:'Volume (11+)' }

const sameName = (a, b) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase()
export function isSameExercise(a, id, name) {
  return (!!id && a.exerciseId === id) || sameName(a.name, name)
}

// ─── Personal bests ───────────────────────────────────────────────────────────
// The best thing `sets` did that `before` (every earlier set of the lift) had not:
//   weight   heavier than ever
//   reps     more reps than ever at a weight already lifted, and stronger overall
//   e1rm     a higher estimated max at a weight not lifted before
// A light set with a lot of reps is not a record, so warmups never set one off.
export function findRecord(before, sets) {
  const prior = clean(before)
  const today = clean(sets)
  const top = topSet(today)
  if (!top || !prior.length) return null

  const priorMax = max(prior.map(s => s.weight))
  if (top.weight > priorMax) return { kind:'weight', set:top, gain:top.weight - priorMax, note:'Heaviest yet' }

  const repsAt = (w) => max(prior.filter(s => s.weight === w).map(s => s.reps))
  const priorE = max(prior.map(s => e1rm(s) || 0))
  const bestE = today.reduce((b, s) => (e1rm(s) || 0) > (e1rm(b) || 0) ? s : b, today[0])
  if (priorE > 0 && (e1rm(bestE) || 0) > priorE + 0.01) {
    const had = repsAt(bestE.weight)
    // A set too long to estimate can still beat this one at the same weight
    if (had > 0 && bestE.reps > had) return { kind:'reps', set:bestE, gain:bestE.reps - had, note:'Most reps at this weight' }
    if (!prior.some(s => s.weight >= bestE.weight && s.reps >= bestE.reps)) {
      return { kind:'e1rm', set:bestE, gain:e1rm(bestE) - priorE, note:`Best estimated max, ${Math.round(e1rm(bestE))} lb` }
    }
  }

  // Same top weight, more reps. Covers bodyweight lifts and sets too long to estimate.
  if (top.weight === priorMax && top.reps > repsAt(top.weight)) {
    return { kind:'reps', set:top, gain:top.reps - repsAt(top.weight), note: top.weight > 0 ? 'Most reps at this weight' : 'Most reps in a set' }
  }
  return null
}

// ─── History of one lift ──────────────────────────────────────────────────────
// Oldest first, one entry per session that logged it. `record` marks a session
// that beat everything before it. Interval rounds are not lifts: see intervalHistory.
export function liftHistory(sessions, exerciseId, name) {
  const before = []
  return [...(sessions || [])]
    .sort((a, b) => new Date(sessionDate(a)) - new Date(sessionDate(b)))
    .flatMap(sess => {
      const sets = clean((sess.exercises || []).filter(e => isSameExercise(e, exerciseId, name) && !isIntervalEntry(e)).flatMap(e => e.sets || []))
      if (!sets.length) return []
      const top = topSet(sets)
      const record = findRecord(before, sets)
      before.push(...sets)
      const est = max(sets.map(s => e1rm(s) || 0))
      return [{
        date: sessionDate(sess), sets, top, record,
        weight: top.weight, reps: top.reps, band: getRepBand(top.reps),
        e1rm: est || null,
        volume: sets.reduce((a, s) => a + s.weight * s.reps, 0),
        maxReps: max(sets.map(s => s.reps)),
        totalReps: sets.reduce((a, s) => a + s.reps, 0),
      }]
    })
}

// How the latest session compares with the best before it. Compared inside its own
// rep range, so a block of tens is not marked down against heavy triples.
export function liftStatus(history) {
  const last = history?.[history.length - 1]
  if (!last) return null
  const earlier = history.slice(0, -1).filter(h => h.band === last.band)
  if (!earlier.length) return null
  const rec = findRecord(earlier.flatMap(h => h.sets.filter(s => getRepBand(s.reps) === last.band)), last.sets.filter(s => getRepBand(s.reps) === last.band))
  if (rec) {
    const label = rec.kind === 'weight' ? `+${fmtNum(rec.gain)} lb`
      : rec.kind === 'reps' ? `+${rec.gain} rep${rec.gain !== 1 ? 's' : ''}`
      : `Est. max +${Math.max(1, Math.round(rec.gain))} lb`
    return { kind:'up', label, note:rec.note, set:rec.set }
  }
  const best = topSet(earlier.map(h => h.top))
  if (last.weight === best.weight && last.reps === best.reps) return { kind:'level', label:'Matched your best' }
  return { kind:'below', label:`Best ${setText(best)}`, best }
}

// Heaviest weight for each rep count, leaving out any row beaten on both weight and reps
export function repBests(history) {
  const all = (history || []).flatMap(h => h.sets.map(s => ({ ...s, date:h.date })))
  const byReps = new Map()
  all.forEach(s => { const b = byReps.get(s.reps); if (!b || s.weight > b.weight) byReps.set(s.reps, s) })
  const rows = [...byReps.values()]
  return rows.filter(r => !rows.some(o => o.reps > r.reps && o.weight >= r.weight)).sort((a, b) => a.reps - b.reps)
}

// ─── Chart metrics ────────────────────────────────────────────────────────────
// Which lines make sense for this lift. An estimated max needs a known load, so
// lifts done largely at bodyweight count reps instead.
export const METRICS = {
  e1rm:      { label:'Est. max',   unit:'lb' },
  weight:    { label:'Top weight', unit:'lb' },
  volume:    { label:'Volume',     unit:'lb' },
  maxReps:   { label:'Best set',   unit:'reps' },
  totalReps: { label:'Total reps', unit:'reps' },
}
export function metricsFor(history) {
  const sets = (history || []).flatMap(h => h.sets)
  if (!sets.length) return []
  const bw = sets.filter(s => !(s.weight > 0)).length / sets.length
  if (bw === 1) return ['maxReps', 'totalReps']
  if (bw >= 0.25) return ['maxReps', 'weight', 'totalReps']
  const estimated = history.filter(h => h.e1rm).length
  return estimated >= history.length / 2 ? ['e1rm', 'weight', 'volume'] : ['weight', 'volume']
}
export function metricPoints(history, metric) {
  return (history || []).filter(h => h[metric] != null).map(h => ({ t:new Date(h.date).getTime(), value:h[metric], entry:h }))
}

// Round axis steps that cover [lo, hi] in about `count` intervals
export function niceTicks(lo, hi, count = 3) {
  if (lo === hi) { const p = Math.max(1, Math.abs(lo) * 0.05); lo = Math.max(0, lo - p); hi += p }
  const raw = (hi - lo) / count
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = Math.max(1, [1, 2, 5, 10].map(m => m * mag).find(s => s >= raw))
  const ticks = []
  for (let v = Math.floor(lo / step) * step; v < hi + step; v += step) ticks.push(Math.round(v))
  return ticks
}

// ─── Training overview ────────────────────────────────────────────────────────
const DAY = 86400000

// Monday, local time
export function weekStart(d) {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  x.setDate(x.getDate() - (x.getDay() + 6) % 7)
  return x
}

// Sets that were real work. Warmups are not flagged when logged, so leave out sets
// under 60% of that session's top weight, and any rated below RPE 6.
export const WARMUP_SHARE = 0.6
export function hardSets(sets) {
  const list = clean(sets)
  const top = max(list.map(s => s.weight))
  return list.filter(s => !(s.weight > 0 && s.weight < top * WARMUP_SHARE) && !(s.rpe && s.rpe < 6))
}

// The last `count` calendar weeks, oldest first, this week last:
// [{ start, sessions, sets: { Legs: 12, ... } }]. groupOf names a muscle group for an exercise.
export function trainingWeeks(sessions, count, groupOf, now = new Date()) {
  const weeks = Array.from({ length:count }, (_, i) => {
    const start = weekStart(now)
    start.setDate(start.getDate() - 7 * (count - 1 - i))
    return { start:start.getTime(), sessions:0, sets:{} }
  })
  const byStart = new Map(weeks.map(w => [w.start, w]))
  ;(sessions || []).forEach(sess => {
    const w = byStart.get(weekStart(sessionDate(sess)).getTime())
    if (!w || !(sess.exercises || []).some(e => clean(e.sets).length)) return
    w.sessions++
    sess.exercises.forEach(ex => {
      const n = hardSets(ex.sets).length
      if (n) { const g = groupOf(ex); w.sets[g] = (w.sets[g] || 0) + n }
    })
  })
  return weeks
}

// Weeks an average should cover: finished ones, from the first week ever trained.
// Someone in their first week gets that week.
export function averageWeeks(weeks, sessions) {
  if (!sessions?.length) return []
  const first = weekStart(Math.min(...sessions.map(s => new Date(sessionDate(s)).getTime()))).getTime()
  const full = weeks.slice(0, -1).filter(w => w.start >= first)
  return full.length ? full : weeks.slice(-1)
}

// Where each current lift stands. A best counts within its rep range.
//   climbing  a new best in the last 3 weeks
//   stalled   3 or more weeks and 3 or more sessions since the last one
//   steady    anything else
// Lifts with under 3 sessions, or not done in 6 weeks, are left out.
export function liftStanding(history, now = Date.now()) {
  if (!history || history.length < 3) return null
  const last = history[history.length - 1]
  if (now - new Date(last.date) > 42 * DAY) return null
  // Step back to the last session that broke new ground: a best, or a first in its rep range
  let i = history.length - 1, status = null
  for (; i >= 0; i--) {
    status = liftStatus(history.slice(0, i + 1))
    if (!status || status.kind === 'up') break
  }
  const at = history[i]
  const recent = now - new Date(at.date) <= 21 * DAY
  const since = history.length - 1 - i
  if (status && recent) return { kind:'climbing', label:status.label, note:status.note, set:status.set, date:at.date, since }
  const best = topSet(history.filter(h => h.band === last.band).map(h => h.top))
  return { kind: !recent && since >= 3 ? 'stalled' : 'steady', set:best, date:at.date, since }
}
