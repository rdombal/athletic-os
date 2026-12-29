import test from 'node:test'
import assert from 'node:assert/strict'
import { e1rm, findRecord, liftHistory, liftStatus, repBests, metricsFor, niceTicks, setText, hardSets, trainingWeeks, averageWeeks, liftStanding, weekStart } from '../app/progress.mjs'

const S = (weight, reps) => ({ weight, reps })
const sess = (day, ...sets) => ({ logged_at:`2026-01-${String(day).padStart(2, '0')}T12:00:00Z`, exercises:[{ exerciseId:'x', name:'Bench Press', sets }] })
const hist = (...list) => liftHistory(list, 'x', 'Bench Press')

test('a best is measured against all history, not the last session', () => {
  assert.equal(findRecord([S(200, 5), S(180, 5)], [S(185, 5)]), null)
  assert.equal(findRecord([S(200, 5), S(180, 5)], [S(205, 1)]).kind, 'weight')
})
test('more reps at the same weight is a best', () => {
  const r = findRecord([S(135, 6)], [S(135, 10)])
  assert.equal(r.kind, 'reps'); assert.equal(r.gain, 4)
  assert.equal(findRecord([S(135, 12)], [S(135, 15)]).gain, 3)
})
test('a stronger set at a new, lighter weight is a best estimated max', () => {
  assert.equal(findRecord([S(200, 1)], [S(180, 8)]).kind, 'e1rm')
})
test('light high-rep sets and firsts are not bests', () => {
  assert.equal(findRecord([S(200, 5)], [S(45, 20)]), null)
  assert.equal(findRecord([S(135, 12), S(140, 1)], [S(135, 10)]), null)
  assert.equal(findRecord([], [S(135, 5)]), null)
})
test('bodyweight reps count', () => {
  assert.equal(findRecord([S(0, 8)], [S(0, 10)]).note, 'Most reps in a set')
  const h = hist(sess(1, S(0, 8)), sess(3, S(0, 10)))
  assert.equal(h.length, 2)
  assert.equal(liftStatus(h).label, '+2 reps')
  assert.deepEqual(metricsFor(h), ['maxReps', 'totalReps'])
  assert.equal(setText(S(0, 1)), '1 rep')
})
test('status: up, matched, below, and only within a rep range', () => {
  assert.equal(liftStatus(hist(sess(1, S(135, 6)), sess(2, S(135, 10)))).label, '+4 reps')
  assert.equal(liftStatus(hist(sess(1, S(135, 6)), sess(2, S(135, 6)))).kind, 'level')
  assert.equal(liftStatus(hist(sess(1, S(185, 5)), sess(2, S(175, 5)))).label, 'Best 185 lb × 5')
  assert.equal(liftStatus(hist(sess(1, S(225, 3)), sess(2, S(155, 10)))), null)
})
test('history sorts by date, joins repeats in a session and marks bests', () => {
  const twice = sess(2, S(140, 5)); twice.exercises.push({ exerciseId:'y', name:'bench press', sets:[S(150, 3)] })
  const h = hist(twice, sess(1, S(135, 5)))
  assert.equal(h[0].weight, 135); assert.equal(h[1].weight, 150); assert.equal(h[1].sets.length, 2)
  assert.equal(h[0].record, null); assert.equal(h[1].record.kind, 'weight')
})
test('rep bests drop rows beaten on weight and reps', () => {
  assert.deepEqual(repBests(hist(sess(1, S(185, 5), S(155, 8), S(150, 3), S(135, 8)))).map(s => [s.weight, s.reps]), [[185, 5], [155, 8]])
})
test('estimated max stops at 10 reps', () => {
  assert.equal(e1rm(S(200, 1)), 200); assert.equal(e1rm(S(150, 10)), 200); assert.equal(e1rm(S(100, 11)), null)
})
test('ticks cover the range', () => {
  for (const [a, b] of [[135, 205], [100, 100], [8, 12], [0, 0], [3200, 9100]]) {
    const t = niceTicks(a, b); assert.ok(t[0] <= a && t.at(-1) >= b && t.length <= 6 && new Set(t).size === t.length, `${a}-${b}: ${t}`)
  }
})

test('hard sets leave out warmups and easy sets, keep bodyweight', () => {
  assert.equal(hardSets([S(95, 8), S(135, 5), S(185, 5), S(185, 5)]).length, 3)
  assert.equal(hardSets([S(0, 10), S(25, 5)]).length, 2)
  assert.equal(hardSets([{ ...S(100, 5), rpe:5 }, { ...S(100, 5), rpe:8 }]).length, 1)
})
test('weeks run Monday to Sunday and include empty ones', () => {
  const now = new Date(2026, 0, 21, 12)   // Wednesday
  assert.equal(weekStart(new Date(2026, 0, 25, 23)).getDate(), 19)
  const at = (d, ...sets) => ({ logged_at:new Date(2026, 0, d, 9).toISOString(), exercises:[{ name:'Bench Press', sets }] })
  const list = [at(5, S(100, 5), S(100, 5)), at(11, S(100, 5)), at(20, S(100, 5)), at(21)]
  const w = trainingWeeks(list, 4, () => 'Chest', now)
  assert.deepEqual(w.map(x => x.sessions), [0, 2, 0, 1])
  assert.equal(w[1].sets.Chest, 3)
  assert.equal(averageWeeks(w, list).length, 2)          // not the week before training began, nor this one
  assert.equal(averageWeeks(w, [at(20, S(100, 5))]).length, 1)
  assert.deepEqual(averageWeeks(w, []), [])
})
test('standing: climbing, stalled, steady, and lifts left out', () => {
  const now = new Date('2026-01-31T12:00:00Z').getTime()
  const st = (...l) => liftStanding(hist(...l), now)
  assert.equal(st(sess(1, S(100, 5)), sess(8, S(105, 5)), sess(20, S(110, 5))).kind, 'climbing')
  const stalled = st(sess(1, S(100, 5)), sess(3, S(110, 5)), sess(10, S(105, 5)), sess(18, S(110, 5)), sess(28, S(105, 5)))
  assert.equal(stalled.kind, 'stalled'); assert.equal(stalled.since, 3); assert.equal(stalled.set.weight, 110)
  assert.equal(st(sess(1, S(100, 5)), sess(3, S(110, 5)), sess(28, S(105, 5))).kind, 'steady')
  // Moving to a new rep range restarts the clock
  assert.equal(st(sess(1, S(110, 5)), sess(3, S(110, 5)), sess(5, S(105, 5)), sess(25, S(80, 10))).kind, 'steady')
  assert.equal(st(sess(1, S(100, 5)), sess(3, S(110, 5))), null)
  assert.equal(liftStanding(hist(sess(1, S(100, 5)), sess(2, S(100, 5)), sess(3, S(110, 5))), now + 60 * 86400000), null)
})
