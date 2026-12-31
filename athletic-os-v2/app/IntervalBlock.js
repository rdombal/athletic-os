'use client'
// Bike / row intervals: set the plan, run it on a full-screen timer, save the rounds.
// The screen itself says what to do: gold while it's hard, dark while it's easy.
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button, Chip, ChipRow, Field, TextInput, Icon, IconButton } from './ui'
import { useWakeLock } from './ui/useWakeLock'
import { LEAD_IN, clock, entrySummary, hardText, planSeconds, roundSets, roundsDone, segmentAt, segments, setRounds } from './intervals.mjs'
import c from './Intervals.module.css'

const stack = (gap) => ({ display:'flex', flexDirection:'column', gap })
const buzz = (p) => { try { navigator.vibrate?.(p) } catch {} }
const read = (k) => { try { return localStorage.getItem(k) } catch { return null } }
const write = (k, v) => { try { localStorage.setItem(k, v) } catch {} }
const SOUND_KEY = 'hale_interval_sound', MACHINE_KEY = 'hale_interval_machine', UNIT_KEY = 'hale_interval_unit'
const MACHINES = ['Bike', 'Rower'], UNITS = ['meters', 'cal']

// ─── Sound ────────────────────────────────────────────────────────────────────
// Three short ticks lead into every change; then high means go hard, low means ease off.
let ctx = null
function wakeSound() {   // needs a tap the first time, and again after the phone was locked
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)()
    if (ctx.state !== 'running') ctx.resume().catch(() => {})
  } catch {}
}
function tone(freq, secs, delay = 0) {
  if (!ctx) return
  try {
    const o = ctx.createOscillator(), g = ctx.createGain(), at = ctx.currentTime + delay
    o.frequency.value = freq; o.connect(g); g.connect(ctx.destination)
    g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.4, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + secs)
    o.start(at); o.stop(at + secs + 0.02)
  } catch {}
}
const CUES = {
  tick: () => tone(660, 0.1),
  hard: () => { tone(1047, 0.16); tone(1319, 0.4, 0.16) },
  easy: () => tone(392, 0.6),
  done: () => { tone(784, 0.18); tone(1047, 0.18, 0.2); tone(1319, 0.6, 0.4) },
}

function Track({ segs, at, preview }) {
  return (
    <div className={c.track} data-preview={preview || undefined} aria-hidden="true">
      {segs.map((s, i) => {
        const f = preview ? 0 : Math.min(1, Math.max(0, (at - s.start) / (s.end - s.start)))
        return (
          <span key={i} className={c.seg} data-kind={s.kind} style={{ flexGrow: s.end - s.start }}>
            {f > 0 && <span className={c.fill} style={{ transform:`scaleX(${f})` }} />}
          </span>
        )
      })}
    </div>
  )
}

function StepRow({ label, value, onLess, onMore, lessOff, moreOff }) {
  return (
    <div className={c.row} role="group" aria-label={label}>
      <span className={`t-callout ${c.rowLabel}`}>{label}</span>
      {onLess && <button className={c.step} aria-label={`Less: ${label}`} disabled={lessOff} onClick={onLess}><Icon name="minus" size={18} strokeWidth={2} /></button>}
      <span className={c.rowValue} aria-live="polite">{value}</span>
      {onMore && <button className={c.step} aria-label={`More: ${label}`} disabled={moreOff} onClick={onMore}><Icon name="plus" size={18} strokeWidth={2} /></button>}
    </div>
  )
}

// Rounds, hard and easy time. 5-second steps under a minute, 15 above.
export function PlanEditor({ plan, onChange }) {
  const n = plan.work.length
  const same = plan.work.every(s => s === plan.work[0])
  const more = (s) => Math.min(3600, s + (s < 60 ? 5 : 15))
  const less = (s) => Math.max(5, s - (s <= 60 ? 5 : 15))
  const setHard = (s) => onChange({ ...plan, work: plan.work.map(() => s) })
  return (
    <div className={c.rows}>
      {same
        ? <StepRow label="Rounds" value={n} lessOff={n <= 1} moreOff={n >= 60} onLess={() => onChange(setRounds(plan, n - 1))} onMore={() => onChange(setRounds(plan, n + 1))} />
        : <StepRow label="Rounds" value={n} />}
      {same
        ? <StepRow label="Hard" value={clock(plan.work[0])} lessOff={plan.work[0] <= 5} onLess={() => setHard(less(plan.work[0]))} onMore={() => setHard(more(plan.work[0]))} />
        : <StepRow label="Hard" value={hardText(plan)} />}
      <StepRow label="Easy" value={clock(plan.rest)} lessOff={plan.rest <= 5} onLess={() => onChange({ ...plan, rest: less(plan.rest) })} onMore={() => onChange({ ...plan, rest: more(plan.rest) })} />
    </div>
  )
}

// ─── The timer ────────────────────────────────────────────────────────────────
// Time comes from the clock on the wall, so a locked phone or a stalled tab stays right.
function Runner({ name, plan, onEnd }) {
  const segs = useMemo(() => segments(plan), [plan])
  const total = segs[segs.length - 1].end
  const [run, setRun] = useState(() => ({ from: -LEAD_IN, startedAt: Date.now(), cut: {} }))
  const [now, setNow] = useState(Date.now)
  const [sound, setSound] = useState(() => read(SOUND_KEY) !== 'off')
  const mainRef = useRef(null)
  const heard = useRef({ i: -1, left: null })
  const ended = useRef(false)

  const running = run.startedAt != null
  const timeOf = (r, at) => r.from + (r.startedAt != null ? Math.max(0, at - r.startedAt) / 1000 : 0)
  const t = Math.min(total, timeOf(run, now))
  const i = segmentAt(segs, t)
  const seg = segs[i]
  const left = Math.ceil((seg ? seg.end : i < 0 ? 0 : t) - t)
  const next = segs[i + 1]
  const kind = i < 0 ? 'ready' : seg?.kind || 'done'

  useEffect(() => { mainRef.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => {
    if (!running) return
    const id = setInterval(() => setNow(Date.now()), 100)
    return () => clearInterval(id)
  }, [running])
  useEffect(() => {
    const back = () => { if (document.visibilityState === 'visible') { wakeSound(); setNow(Date.now()) } }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [])

  const cue = (k) => { if (sound) { wakeSound(); CUES[k]() } }
  useEffect(() => {
    const was = heard.current
    heard.current = { i, left }
    if (i >= segs.length) {
      if (ended.current) return
      ended.current = true
      cue('done'); buzz([60, 100, 60, 100, 60])
      onEnd(roundsDone(segs, total, run.cut))
    } else if (i !== was.i) {
      if (kind !== 'ready') { cue(kind); buzz(kind === 'hard' ? [80, 60, 80] : 160) }
    } else if (running && left !== was.left && left <= 3 && left > 0) { cue('tick'); buzz(20) }
  }, [i, left, running])

  const pause = () => { const at = Date.now(); setNow(at); setRun(r => ({ ...r, from: timeOf(r, at), startedAt: null })) }
  const resume = () => { wakeSound(); const at = Date.now(); setNow(at); setRun(r => ({ ...r, startedAt: at })) }
  const jump = (to, cut) => { wakeSound(); const at = Date.now(); setNow(at); setRun(r => ({ from: to, startedAt: r.startedAt != null ? at : null, cut })) }
  const skip = () => jump(seg ? seg.end : 0, seg?.kind === 'hard' ? { ...run.cut, [seg.round]: t - seg.start } : run.cut)
  // Like a music player: back to the start of this stretch, or the one before if it just began
  const back = () => {
    const to = i < 0 ? null : t - seg.start > 3 ? seg : segs[i - 1]
    const cut = Object.fromEntries(Object.entries(run.cut).filter(([r]) => to && +r < to.round))
    jump(to ? to.start : -LEAD_IN, cut)
  }
  const toggleSound = () => { const on = !sound; setSound(on); write(SOUND_KEY, on ? 'on' : 'off'); if (on) { wakeSound(); CUES.tick() } }

  const n = plan.work.length
  const round = seg ? seg.round + 1 : i < 0 ? 1 : n
  const phase = { ready:'Get ready', hard:'Hard', easy:'Easy', done:'Done' }[kind]
  const then = !next ? 'Then you’re done'
    : next.kind === 'easy' ? `Then easy for ${clock(next.end - next.start)}`
    : i < 0 ? `${clock(next.end - next.start)} hard to start`
    : `Then ${next.round === n - 1 ? 'the last round' : `round ${next.round + 1}`}, ${clock(next.end - next.start)} hard`
  const face = clock(left)

  return (
    <div className={`${c.screen} ${kind === 'hard' ? 'theme-hard' : 'theme-gym'}`} data-phase={kind} role="dialog" aria-modal="true" aria-label={`${name} timer`}>
      <div className={c.run}>
        <div className={c.head}>
          <div>
            <div className={`${c.round} t-num`}>Round {round} of {n}</div>
            <div className="t-callout t-num c-2">{clock(Math.ceil(total - Math.max(0, t)))} left in total</div>
          </div>
          <IconButton filled icon={sound ? 'sound' : 'mute'} label={sound ? 'Turn sound off' : 'Turn sound on'} onClick={toggleSound} />
        </div>
        <div className={c.trackArea}><Track segs={segs} at={t} /></div>
        <div className={c.clock}>
          <div className={c.phase}>{running ? phase : 'Paused'}</div>
          <div className={c.digits} data-long={face.length > 4 || undefined} role="timer" aria-label={`${phase}, ${face} left`}>{face}</div>
          <div className={`${c.next} t-num`}>{then}</div>
        </div>
        <div className={c.controls}>
          <div className={c.buttons}>
            <button className={c.side} aria-label={i < 0 ? 'Restart countdown' : 'Back'} onClick={back}><Icon name="back" size={28} strokeWidth={2} /></button>
            <button ref={mainRef} className={c.main} aria-label={running ? 'Pause' : 'Resume'} onClick={running ? pause : resume}><Icon name={running ? 'pause' : 'play'} size={40} strokeWidth={2.4} /></button>
            <button className={c.side} aria-label={i < 0 ? 'Start now' : 'Skip ahead'} onClick={skip}><Icon name="skip" size={28} strokeWidth={2} /></button>
          </div>
          {/* Only while paused, so a sweaty thumb can't end the workout */}
          <button className={`${c.end} t-callout`} data-off={running || undefined} onClick={() => onEnd(roundsDone(segs, t, run.cut))}
            style={{ border:'none', background:'none', padding:'0 16px', fontWeight:600 }}>End workout here</button>
        </div>
      </div>
      <div className={c.srOnly} role="status">{kind === 'ready' ? 'Get ready' : `${phase}, round ${round} of ${n}`}</div>
    </div>
  )
}

// ─── After the last round: check it, add what the monitor says, save ──────────
function Review({ name, planned, start, info, updating, onSave, onDiscard }) {
  const [work, setWork] = useState(start)
  const asksMachine = /\bbike\b/i.test(name) && /\brow/i.test(name)
  const [machine, setMachine] = useState(info.machine || (asksMachine ? read(MACHINE_KEY) : null))
  const [rpe, setRpe] = useState(info.rpe || null)
  const [amount, setAmount] = useState(info.amount ? String(info.amount) : '')
  const [unit, setUnit] = useState(info.unit || read(UNIT_KEY) || UNITS[0])
  const n = work.length
  const headRef = useRef(null)
  useEffect(() => { headRef.current?.focus({ preventScroll: true }) }, [])
  const save = () => {
    if (machine) write(MACHINE_KEY, machine)
    const num = parseFloat(amount)
    if (num > 0) write(UNIT_KEY, unit)
    onSave(work, { ...(machine ? { machine } : {}), ...(rpe ? { rpe } : {}), ...(num > 0 ? { amount:num, unit } : {}) })
  }
  return (
    <div className={`${c.screen} theme-gym`} role="dialog" aria-modal="true" aria-label="Review intervals">
      <div className={`${c.review} screen-enter`}>
        <div style={stack(8)}>
          <h2 ref={headRef} tabIndex={-1} className="t-display" style={{ outline:'none' }}>{n >= planned.work.length ? 'All rounds done.' : `${n} of ${planned.work.length} rounds.`}</h2>
          <p className="t-body c-2 t-num">{clock(work.reduce((a, b) => a + b, 0))} of hard work</p>
        </div>
        <div className={c.rows}>
          <StepRow label="Rounds finished" value={n} lessOff={n <= 1} moreOff={n >= 60}
            onLess={() => setWork(w => w.slice(0, -1))} onMore={() => setWork(w => [...w, planned.work[w.length] ?? w[w.length - 1]])} />
        </div>
        {asksMachine && (
          <Field label="Which machine">
            <ChipRow>{MACHINES.map(m => <Chip key={m} selected={machine === m} onClick={() => setMachine(m)}>{m}</Chip>)}</ChipRow>
          </Field>
        )}
        <Field label="How hard, out of 10 (optional)">
          <div style={{ display:'flex', gap:8 }}>{[6, 7, 8, 9, 10].map(v => <Chip key={v} selected={rpe === v} onClick={() => setRpe(rpe === v ? null : v)} style={{ flex:1, minWidth:0, padding:0, justifyContent:'center' }}>{v}</Chip>)}</div>
        </Field>
        <Field label="Total from the monitor (optional)" htmlFor="iv-amount">
          <div style={{ display:'flex', gap:8, alignItems:'center' }}>
            <TextInput id="iv-amount" type="number" inputMode="decimal" min="0" value={amount} onChange={setAmount} style={{ flex:1, minWidth:0 }} />
            {UNITS.map(u => <Chip key={u} selected={unit === u} onClick={() => setUnit(u)}>{u}</Chip>)}
          </div>
        </Field>
        <div style={{ ...stack(8), marginTop:'auto' }}>
          <Button full icon="check" onClick={save} style={{ height:64, fontSize:18 }}>{updating ? 'Update' : 'Save'} {n} round{n !== 1 ? 's' : ''}</Button>
          <Button full variant="quiet" onClick={onDiscard}>{updating ? 'Cancel' : 'Don’t save'}</Button>
        </div>
      </div>
    </div>
  )
}

// ─── In the session: the plan, and what was logged ────────────────────────────
// entry: this session's log for the exercise · last: the previous session's
export default function IntervalBlock({ ex, entry, last, onLog, onCard }) {
  const [plan, setPlan] = useState(ex.interval)
  const [stage, setStage] = useState('ready')     // ready | run | review
  const [done, setDone] = useState([])
  const segs = useMemo(() => segments(plan), [plan])
  const logged = (entry?.sets || []).filter(Boolean)
  const open = stage !== 'ready'
  useWakeLock(open)
  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [open])

  const review = (work) => { setDone(work); setStage('review') }
  const start = () => { wakeSound(); buzz(12); setStage('run') }
  const save = (work, info) => {
    setStage('ready'); buzz([18, 60, 18])
    // A later fix keeps the easy time that was actually used
    const { rest, planned } = entry?.interval || { rest: plan.rest, planned: plan.work.length }
    onLog(roundSets(work), { rest, planned, ...info })
  }
  const lastTime = last?.sets?.some(Boolean) ? entrySummary(last) : null
  const now = logged.length ? entrySummary(entry) : null

  return (
    <div className={onCard ? c.onCard : undefined} style={stack(20)}>
      <div style={stack(8)}>
        <h2 className={onCard ? 't-title2' : 't-display'} style={onCard ? undefined : { fontSize:36, lineHeight:1.1 }}>{ex.name}</h2>
        {now
          ? <span className="t-subhead t-num" style={{ color:'var(--c-done)', fontWeight:600 }}>{now.text}{now.details ? ` · ${now.details}` : ''}</span>
          : <span className="t-subhead c-2 t-num">{clock(planSeconds(plan))} in total{lastTime ? ` · Last time ${[lastTime.text, lastTime.details].filter(Boolean).join(' · ')}` : ''}</span>}
      </div>
      {now ? (
        <Button variant="secondary" size="md" icon="edit" onClick={() => review(logged.map(s => s.secs))} style={{ alignSelf:'flex-start' }}>Edit</Button>
      ) : (
        <>
          <Track segs={segs} preview />
          <PlanEditor plan={plan} onChange={setPlan} />
          {ex.notes && <p className="t-subhead c-2">{ex.notes}</p>}
          <div style={stack(4)}>
            <Button full icon="play" onClick={start} style={{ height:64, fontSize:18 }}>Start</Button>
            <Button full variant="quiet" onClick={() => review(plan.work)}>Log without the timer</Button>
          </div>
        </>
      )}
      {open && typeof document !== 'undefined' && createPortal(
        stage === 'run'
          ? <Runner name={ex.name} plan={plan} onEnd={work => work.length ? review(work) : setStage('ready')} />
          : <Review name={ex.name} planned={plan} start={done} info={entry?.interval || {}} updating={logged.length > 0} onSave={save} onDiscard={() => setStage('ready')} />,
        document.body)}
    </div>
  )
}
