import test from 'node:test'
import assert from 'node:assert/strict'
import { planOf, planSeconds, planText, segments, segmentAt, roundsDone, withPlan, entrySummary, roundSets, isIntervalEntry, intervalHistory, setRounds } from '../app/intervals.mjs'
import { liftHistory } from '../app/progress.mjs'

const plan = (targetReps, rest = {}) => planOf({ name:'Intervals: Bike or Rower', sets:1, targetReps, ...rest })

test('reads the ways programs write intervals, and the total matches', () => {
  const cases = [
    ['3 rounds: 3 min hard / 2 min easy (15 min)', 3, 180, 120, 15],
    ['5 rounds: 2 min hard / 1 min easy (15 min)', 5, 120, 60, 15],
    ['10 rounds: 30s hard / 60s easy (15 min)', 10, 30, 60, 15],
    ['4 rounds: 2:30 hard / 1:15 easy (15 min)', 4, 150, 75, 15],
    ['6 rounds: 30s hard / 90s easy (12 min)', 6, 30, 90, 12],
    ['8 rounds: 1 min hard / 45s easy (14 min)', 8, 60, 45, 14],
    ['5 x 40 sec on / 20 sec off', 5, 40, 20, 5],
  ]
  for (const [text, n, work, rest, mins] of cases) {
    const p = plan(text)
    assert.deepEqual([p.work.length, p.work[0], p.rest], [n, work, rest], text)
    assert.equal(planSeconds(p), mins * 60, text)
  }
})
test('pyramids keep each length and end on the last hard round', () => {
  const p = plan('Pyramid: 1-2-3-2-1 min hard, 1 min easy between (13 min)')
  assert.deepEqual(p.work, [60, 120, 180, 120, 60])
  assert.equal(p.tail, false); assert.equal(planSeconds(p), 13 * 60)
  assert.equal(planText(p), '1-2-3-2-1 min hard / 1:00 easy')
})
test('machine sprints take their time from the name', () => {
  assert.deepEqual(planOf({ name:'Bike Sprint 8s', sets:4, targetReps:1, restSeconds:40 }), { work:[8, 8, 8, 8], rest:40, tail:false })
})
test('lifts, distances and timed blocks are left alone', () => {
  assert.equal(planOf({ name:'Barbell Row', sets:3, targetReps:8 }), null)
  assert.equal(planOf({ name:'Split Squat', sets:3, targetReps:'8-10/side' }), null)
  assert.equal(plan('5 rounds: 500 m hard / 1 min easy'), null)
  assert.equal(planOf({ name:'Ski Erg', targetReps:'15 cal', timed:{ format:'amrap', minutes:16 } }), null)
  assert.equal(withPlan({ name:'Barbell Row', sets:3 }, true).interval, undefined)
  assert.equal(withPlan({ name:'Rowing Machine Sprint', sets:3 }, true).interval.work.length, 5)
})
test('the clock knows where it is', () => {
  const segs = segments(plan('5 rounds: 2 min hard / 1 min easy (15 min)'))
  assert.equal(segs.length, 10)
  assert.equal(segmentAt(segs, -3), -1)
  assert.equal(segs[segmentAt(segs, 119.9)].kind, 'hard')
  assert.equal(segs[segmentAt(segs, 120)].kind, 'easy')
  assert.equal(segmentAt(segs, 900), 10)
})
test('rounds count when at least half done', () => {
  const segs = segments(plan('5 rounds: 2 min hard / 1 min easy (15 min)'))
  assert.deepEqual(roundsDone(segs, 900), [120, 120, 120, 120, 120])
  assert.deepEqual(roundsDone(segs, 180 + 70), [120, 70])
  assert.deepEqual(roundsDone(segs, 180 + 30), [120])
  assert.deepEqual(roundsDone(segs, 400, { 1: 20 }), [120])
  assert.deepEqual(roundsDone(segs, -5), [])
})
test('summaries cover timed rounds and sessions logged as reps', () => {
  const e = { name:'Intervals: Bike or Rower', sets:roundSets([120, 120]), interval:{ rest:60, machine:'Bike', rpe:9 } }
  assert.equal(entrySummary(e).text, '2 × 2:00'); assert.equal(entrySummary(e).details, 'Bike · 1:00 easy · RPE 9')
  const old = { name:'Intervals: Bike or Rower', sets:[{ weight:0, reps:5 }] }
  assert.ok(isIntervalEntry(old)); assert.equal(entrySummary(old).text, '5 rounds')
  assert.equal(isIntervalEntry({ name:'Barbell Row', sets:[{ weight:95, reps:8 }] }), false)
  const sessions = [{ logged_at:'2026-01-01', exercises:[old] }, { logged_at:'2026-01-08', exercises:[e] }]
  assert.deepEqual(intervalHistory(sessions, null, e.name).map(h => h.rounds), [2, 5])
  assert.equal(liftHistory(sessions, null, e.name).length, 0)
})
test('changing the round count keeps the lengths', () => {
  assert.deepEqual(setRounds({ work:[8, 8], rest:40 }, 3).work, [8, 8, 8])
})
