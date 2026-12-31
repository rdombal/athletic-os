// Interval math, kept free of UI so it can be tested on its own (npm test).
// A plan is { work:[120,120,...], rest:60, tail:true }: seconds hard for each round, the easy
// time after a round, and whether the last round is followed by easy time too.

export const LEAD_IN = 10   // seconds to get your feet in before round 1
export const clock = (sec) => { const s = Math.max(0, Math.round(sec)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
const sum = (list) => list.reduce((a, b) => a + b, 0)
const uniform = (list) => list.every(s => s === list[0])

const MACHINE = /\b(bike|rower|rowing|row erg|ski ?erg|assault|echo|erg|treadmill)\b/i
const SPRINT = /\bsprints?\b.*?\b(\d+)\s*s(?:ec(?:ond)?s?)?\b/i      // "Bike Sprint 8s"
const DUR = String.raw`(\d+:\d{2}|\d+(?:\.\d+)?\s*(?:min(?:ute)?s?\b|s(?:ec(?:ond)?s?)?\b|'|"))`
const HARD = String.raw`(?:\s*(?:hard|on|work|fast|sprint|all[- ]?out))?`
const ROUNDS = new RegExp(String.raw`(?:(\d+)\s*(?:rounds?|sets?|x|×)\s*(?:of|:)?\s*)?${DUR}${HARD}\s*(?:/|,|;|\+|then|with)\s*${DUR}`, 'i')
const LADDER = new RegExp(String.raw`(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?){2,})\s*(min|s)[a-z]*${HARD}\s*(?:/|,|;|\+|then|with)\s*${DUR}`, 'i')

function seconds(text) {
  const t = String(text).trim()
  const c = t.match(/^(\d+):(\d{2})$/)
  if (c) return +c[1] * 60 + +c[2]
  return Math.round(parseFloat(t) * (/min|'/i.test(t) ? 60 : 1))
}
// "(15 min)" after the plan says whether the last easy stretch is counted
function tailOf(text, work, rest, fallback) {
  const m = text.match(/\((\d+(?:\.\d+)?)\s*min[a-z]*\)/i)
  if (!m) return fallback
  const total = m[1] * 60, full = sum(work) + rest * work.length
  return Math.abs(total - full) <= Math.abs(total - (full - rest))
}

// The plan for an exercise, or null when it isn't intervals. Reads the free text programs
// use ("5 rounds: 2 min hard / 1 min easy (15 min)"), so nothing has to be re-imported.
export function planOf(ex) {
  if (!ex || ex.timed) return null
  if (ex.interval?.work?.length) return ex.interval
  if (ex.supersetId) return null
  const text = typeof ex.targetReps === 'string' ? ex.targetReps : ''
  const ladder = text.match(LADDER)
  if (ladder) {
    const unit = /min/i.test(ladder[2]) ? 60 : 1
    const work = ladder[1].split(/[-–]/).map(n => Math.round(parseFloat(n) * unit))
    const rest = seconds(ladder[3])
    return { work, rest, tail: tailOf(text, work, rest, !/between/i.test(text)) }
  }
  const r = text.match(ROUNDS)
  if (r) {
    const n = Math.min(60, +(r[1] || ex.sets || 1)), secs = seconds(r[2]), rest = seconds(r[3])
    if (!n || !secs) return null
    const work = Array(n).fill(secs)
    return { work, rest, tail: tailOf(text, work, rest, true) }
  }
  const sp = String(ex.name || '').match(SPRINT)
  if (sp && MACHINE.test(ex.name)) return { work: Array(ex.sets || 1).fill(+sp[1]), rest: ex.restSeconds || 60, tail: false }
  return null
}

// Cardio machines added by hand carry no plan: start them on one that's easy to adjust
export const DEFAULT_PLAN = { work: [60, 60, 60, 60, 60], rest: 60, tail: true }
export const isMachine = (ex) => MACHINE.test(ex?.name || '') && !/\b(barbell|dumbbell|db|cable|machine row)\b/i.test(ex?.name || '')

// Interval work counts as one thing to finish in a session, however many rounds it has
export const withPlan = (ex, fallback) => {
  const plan = planOf(ex) || (fallback && isMachine(ex) ? DEFAULT_PLAN : null)
  return plan ? { ...ex, interval: plan, sets: 1 } : ex
}

export const planSeconds = (p) => sum(p.work) + p.rest * (p.work.length - (p.tail ? 0 : 1))
const minutes = (s) => s % 60 ? clock(s) : String(s / 60)
export function hardText(p) { return uniform(p.work) ? clock(p.work[0]) : `${p.work.map(minutes).join('-')} min` }
// "5 × 2:00 hard / 1:00 easy"
export function planText(p) { return `${uniform(p.work) ? `${p.work.length} × ` : ''}${hardText(p)} hard / ${clock(p.rest)} easy` }
export const setRounds = (p, n) => ({ ...p, work: Array.from({ length: n }, (_, i) => p.work[i] ?? p.work[p.work.length - 1]) })

// ─── The clock ────────────────────────────────────────────────────────────────
// Every stretch in order: [{ kind:'hard'|'easy', round, start, end }], times from round 1
export function segments(plan) {
  const out = []; let at = 0
  plan.work.forEach((secs, i) => {
    out.push({ kind: 'hard', round: i, start: at, end: at += secs })
    if (plan.rest > 0 && (i < plan.work.length - 1 || plan.tail)) out.push({ kind: 'easy', round: i, start: at, end: at += plan.rest })
  })
  return out
}
// Which stretch a moment falls in: -1 before the start, segs.length once it's over
export function segmentAt(segs, t) {
  if (t < 0) return -1
  const i = segs.findIndex(s => t < s.end)
  return i < 0 ? segs.length : i
}
// Seconds hard for each round done by `t`. `cut` holds rounds skipped partway: { round: seconds }.
// A round left early counts if at least half of it was done.
export function roundsDone(segs, t, cut = {}) {
  return segs.filter(s => s.kind === 'hard').flatMap(s => {
    const full = s.end - s.start
    const secs = Math.floor(cut[s.round] ?? Math.min(full, t - s.start))
    return t > s.start && secs >= full / 2 ? [secs] : []
  })
}

// ─── What gets saved ──────────────────────────────────────────────────────────
// Each round is a set with its hard time. reps is 1 so older code still sees a logged set.
export const roundSets = (work) => work.map(secs => ({ weight: 0, reps: 1, secs }))

// Sessions from before the timer saved rounds as reps, so those are known by name
export const isIntervalEntry = (e) => !!e && (!!e.interval || (e.sets || []).some(s => s?.secs) ||
  /^\s*intervals?\b/i.test(e.name || '') || (SPRINT.test(e.name || '') && MACHINE.test(e.name || '')))

export function entrySummary(e) {
  const sets = (e?.sets || []).filter(Boolean)
  const secs = sets.map(s => s.secs).filter(Boolean)
  const rounds = secs.length || sum(sets.map(s => s.reps || 0))
  const count = `${rounds} round${rounds !== 1 ? 's' : ''}`
  if (!secs.length) return { rounds, hard: null, text: count, details: '' }
  const { rest, machine, rpe, amount, unit } = e.interval || {}
  return {
    rounds, hard: sum(secs),
    text: uniform(secs) ? `${rounds} × ${clock(secs[0])}` : `${count}, ${clock(sum(secs))} hard`,
    details: [machine, rest && `${clock(rest)} easy`, amount && `${Number(amount).toLocaleString('en-US')} ${unit}`, rpe && `RPE ${rpe}`].filter(Boolean).join(' · '),
  }
}

// Newest first
export function intervalHistory(sessions, id, name) {
  const key = (n) => (n || '').trim().toLowerCase()
  return (sessions || []).flatMap(s => (s.exercises || [])
    .filter(e => ((id && e.exerciseId === id) || key(e.name) === key(name)) && isIntervalEntry(e) && e.sets?.some(Boolean))
    .map(e => ({ date: s.logged_at || s.date, entry: e, ...entrySummary(e) })))
    .sort((a, b) => new Date(b.date) - new Date(a.date))
}
