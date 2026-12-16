'use client'
// Import a program from a spreadsheet: file (.csv/.tsv/.xlsx), Google Sheets link, or pasted cells.
// Parsing lives in programImport.js; this screen is source → review (fix columns, preview) → save.
import { useState, useRef, useMemo } from 'react'
import { Button, Card, Chip, ChipRow, Section, Field, TextInput, TextArea, Segmented, Disclosure, ScreenHeader, Icon } from './ui'
import s from './ui/ui.module.css'
import { FIELDS, parseDelimited, readXlsx, analyzeTable, buildProgram, finalizeProgram, mappingPrompt, parseMappingReply, phaseGroups, phaseLabel, prescriptionText } from './programImport'

const pad = { padding:'0 var(--edge)' }
const stack = (gap) => ({ display:'flex', flexDirection:'column', gap })
const MAX_BYTES = 5 * 1024 * 1024

const SOURCES = [{ key:'file', label:'File' }, { key:'sheet', label:'Google Sheet' }, { key:'paste', label:'Paste' }]

export default function ImportProgram({ onBack, onImport, onEdit }) {
  const [source, setSource] = useState('file')
  const [link, setLink] = useState('')
  const [pasted, setPasted] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(null)   // { rows, label, sheets?, sheetIndex?, buffer? }
  const [analysis, setAnalysis] = useState(null)
  const [name, setName] = useState('')
  const [aiState, setAiState] = useState('idle') // idle | working | failed
  const [saving, setSaving] = useState(false)
  const fileRef = useRef(null)

  // Rebuilt only when the data or column mapping changes (not on every keystroke in the name)
  const result = useMemo(() => loaded && analysis ? buildProgram(loaded.rows, analysis) : null, [loaded, analysis])
  const named = () => finalizeProgram({ ...result.program, name: name.trim() })

  const accept = (rows, label, extra = {}) => {
    if (!rows.length) { setError('That looks empty. Check the file or the cells you copied.'); return }
    const a = analyzeTable(rows)
    setLoaded({ rows, label, ...extra })
    setAnalysis(a)
    setName(n => n || a.suggestedName || label.replace(/\.(csv|tsv|txt|xlsx)$/i, '').replace(/_+/g, ' ').trim())
    setError('')
    setAiState('idle')
  }

  const readFile = async (file) => {
    if (!file) return
    setError('')
    if (file.size > MAX_BYTES) { setError('That file is over 5 MB. Try exporting just the program tab.'); return }
    if (/\.pdf$/i.test(file.name)) { setError("PDFs aren't supported yet. Copy the table into Google Sheets or Excel, then import that."); return }
    if (/\.xls$/i.test(file.name)) { setError('Old .xls files aren\'t supported. In Excel, save it as .xlsx or CSV.'); return }
    setBusy(true)
    try {
      if (/\.xlsx$/i.test(file.name)) {
        const buffer = await file.arrayBuffer()
        const { sheets, rows } = await readXlsx(buffer, 0)
        accept(rows, file.name, { sheets, sheetIndex:0, buffer })
      } else {
        accept(parseDelimited(await file.text()), file.name)
      }
    } catch (e) {
      setError(e?.message || "Couldn't read that file.")
    } finally { setBusy(false); if (fileRef.current) fileRef.current.value = '' }
  }

  const switchSheet = async (i) => {
    setBusy(true)
    try { const { rows } = await readXlsx(loaded.buffer, i); accept(rows, loaded.label, { sheets:loaded.sheets, sheetIndex:i, buffer:loaded.buffer }) }
    catch { setError("Couldn't read that tab.") }
    finally { setBusy(false) }
  }

  const loadSheet = async () => {
    setBusy(true); setError('')
    try {
      const res = await fetch(`/api/import/sheet?url=${encodeURIComponent(link.trim())}`)
      if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.error || "Couldn't open that sheet.") }
      accept(parseDelimited(await res.text()), 'Google Sheet')
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  const askClaude = async () => {
    setAiState('working')
    try {
      const res = await fetch('/api/claude', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ prompt: mappingPrompt(loaded.rows) }) })
      const j = await res.json()
      const width = Math.max(...loaded.rows.map(r => r.length))
      const m = parseMappingReply(j.text, width)
      if (!m) throw new Error()
      setAnalysis(a => ({ ...a, ...m, confident: true }))
      setAiState('idle')
    } catch { setAiState('failed') }
  }

  const setField = (i, field) => setAnalysis(a => {
    const mapping = [...a.mapping]
    // Only one column can be the exercise, week, day... (weekly and ignore can repeat)
    if (!['ignore', 'weekly', 'notes'].includes(field)) mapping.forEach((f, j) => { if (f === field && j !== i) mapping[j] = 'ignore' })
    mapping[i] = field
    return { ...a, mapping }
  })

  const save = async () => {
    setSaving(true); setError('')
    try {
      const ok = await onImport(named())
      if (ok === false) setError("Couldn't save the program. Check your connection and try again.")
    } finally { setSaving(false) }
  }

  // ─── Step 1: pick a source ─────────────────────────────────────────────────
  if (!loaded) return (
    <>
      <ScreenHeader title="Import a program" subtitle="From a spreadsheet, a Google Sheet, or cells you copy." onBack={onBack} />
      <div style={{ ...pad, ...stack(20) }}>
        <Segmented label="Import from" options={SOURCES} value={source} onChange={v => { setSource(v); setError('') }} />

        {source === 'file' && (
          <div style={stack(8)}>
            <input ref={fileRef} type="file" accept=".csv,.tsv,.txt,.xlsx,text/csv" hidden onChange={e => readFile(e.target.files?.[0])} />
            <Button full icon="plus" onClick={() => fileRef.current?.click()} disabled={busy}>{busy ? 'Reading' : 'Choose a file'}</Button>
            <p className="t-footnote c-2" style={{ textAlign:'center', fontWeight:400 }}>CSV or Excel (.xlsx)</p>
          </div>
        )}

        {source === 'sheet' && (
          <div style={stack(12)}>
            <Field label="Sheet link" htmlFor="sheet-link" hint='Share the sheet as "Anyone with the link can view". Hale imports the tab the link opens to.'>
              <TextInput id="sheet-link" value={link} onChange={setLink} placeholder="https://docs.google.com/spreadsheets/d/..." inputMode="url" autoComplete="off" />
            </Field>
            <Button full onClick={loadSheet} disabled={busy || !link.trim()}>{busy ? 'Opening' : 'Open sheet'}</Button>
          </div>
        )}

        {source === 'paste' && (
          <div style={stack(12)}>
            <Field label="Cells" htmlFor="paste" hint="Select the table in Sheets, Excel or Numbers, copy, and paste it here. Include the header row.">
              <TextArea id="paste" rows={8} value={pasted} onChange={setPasted} placeholder={'Week\tDay\tExercise\tSets\tReps\n1\tDay 1\tBack Squat\t3\t5'} style={{ fontFamily:'var(--font-mono, ui-monospace, monospace)', fontSize:13 }} />
            </Field>
            <Button full onClick={() => accept(parseDelimited(pasted), 'Pasted cells')} disabled={!pasted.trim()}>Read cells</Button>
          </div>
        )}

        {error && <p className="t-subhead" role="alert" style={{ color:'var(--c-danger)' }}>{error}</p>}

        <Card flat tone="muted" style={stack(8)}>
          <span className="t-callout" style={{ fontWeight:600 }}>What imports well</span>
          <ul className="t-subhead c-2" style={{ margin:0, paddingLeft:18, ...stack(4) }}>
            <li>One row per exercise, with columns like Week, Day, Exercise, Sets, Reps, RPE, Weight, Rest, Notes.</li>
            <li>Or one column per week, with cells like "3x8 @ 135".</li>
            <li>Superset labels like A1 and A2 become supersets. Warm-up rows become the workout's warm-up.</li>
            <li>Column names don't have to match. You can fix them on the next screen.</li>
          </ul>
        </Card>
      </div>
    </>
  )

  // ─── Step 2: review ────────────────────────────────────────────────────────
  const st = result?.stats
  const cols = analysis.mapping.map((field, i) => ({
    i, field,
    header: analysis.headerRow >= 0 ? (loaded.rows[analysis.headerRow][i] || `Column ${i + 1}`) : `Column ${i + 1}`,
    sample: loaded.rows.slice(analysis.headerRow + 1).map(r => r[i]).filter(v => v && !/^-+$/.test(v)).filter((v, k, a) => a.indexOf(v) === k).slice(0, 2).join(' · '),
  }))
  const noExercise = !analysis.mapping.includes('exercise')

  return (
    <>
      <ScreenHeader title="Review import" subtitle={loaded.label} onBack={() => { setLoaded(null); setAnalysis(null) }} backLabel="Choose another source" />
      <div style={{ ...pad, ...stack(24), paddingBottom:32 }}>
        {loaded.sheets?.length > 1 && (
          <ChipRow>
            {loaded.sheets.map((t, i) => <Chip key={t + i} small selected={i === loaded.sheetIndex} onClick={() => switchSheet(i)} disabled={busy}>{t}</Chip>)}
          </ChipRow>
        )}

        <Field label="Program name" htmlFor="imp-name">
          <TextInput id="imp-name" value={name} onChange={setName} placeholder="12-week strength block" />
        </Field>

        {st ? (
          <Card style={stack(6)}>
            <span className="t-headline">{st.phases} phase{st.phases !== 1 ? 's' : ''} · {st.weeks} week{st.weeks !== 1 ? 's' : ''} · {st.workouts} workout{st.workouts !== 1 ? 's' : ''}</span>
            <span className="t-subhead c-2" style={{ fontWeight:400 }}>
              {[`${st.exercises} exercises`, st.withWeight && `${st.withWeight} target weights`, st.withRpe && `${st.withRpe} with RPE`, st.supersets && `${st.supersets} supersets`, st.warmups && `warm-ups on ${st.warmups} workouts`].filter(Boolean).join(' · ') || 'Sets and reps only'}
            </span>
          </Card>
        ) : (
          <Card tone="muted" flat><p className="t-subhead">{result?.warnings?.[0] || 'Nothing to import yet.'}</p></Card>
        )}

        {st && (result.warnings.length > 0 || st.repsDefaulted > 0) && (
          <Card flat tone="muted" style={stack(6)}>
            <span className="t-callout" style={{ fontWeight:600 }}>Worth a look</span>
            {result.warnings.map(w => <p key={w} className="t-subhead c-2" style={{ fontWeight:400 }}>{w}</p>)}
            {st.repsDefaulted > 0 && <p className="t-subhead c-2" style={{ fontWeight:400 }}>{st.repsDefaulted} exercise{st.repsDefaulted > 1 ? 's have' : ' has'} no reps listed, so they're set to 8. You can change them after importing.</p>}
          </Card>
        )}

        <Section title="Columns">
          <div style={stack(10)}>
            {(!analysis.confident || noExercise) && (
              <p className="t-subhead c-2">This layout is unusual. Check each column below, or let Claude take a pass.</p>
            )}
            <Card style={{ padding:'4px 16px' }}>
              {cols.map(c => (
                <div key={c.i} style={{ display:'flex', alignItems:'center', gap:12, padding:'10px 0', borderTop: c.i ? '1px solid var(--c-line)' : 'none' }}>
                  <span style={{ flex:1, minWidth:0, ...stack(2) }}>
                    <span className="t-callout" style={{ fontWeight:600, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{c.header}</span>
                    <span className="t-footnote c-2" style={{ fontWeight:400, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{c.sample || 'Empty'}</span>
                  </span>
                  <select aria-label={`${c.header} is`} className={s.input} value={c.field} onChange={e => setField(c.i, e.target.value)}
                    style={{ width:'auto', minWidth:132, minHeight:40, padding:'8px 30px 8px 12px', fontSize:15, flexShrink:0, color: c.field === 'ignore' ? 'var(--c-text-3)' : 'var(--c-text)',
                      backgroundImage:'linear-gradient(45deg, transparent 50%, currentColor 50%), linear-gradient(135deg, currentColor 50%, transparent 50%)',
                      backgroundPosition:'calc(100% - 16px) 50%, calc(100% - 11px) 50%', backgroundSize:'5px 5px', backgroundRepeat:'no-repeat' }}>
                    {FIELDS.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}
                  </select>
                </div>
              ))}
            </Card>
            <Button variant="quiet" size="md" icon="sparkle" onClick={askClaude} disabled={aiState === 'working'}>
              {aiState === 'working' ? 'Reading your sheet' : 'Let Claude read the columns'}
            </Button>
            {aiState === 'failed' && <p className="t-footnote" role="alert" style={{ color:'var(--c-danger)', textAlign:'center' }}>Claude couldn't make sense of it. Set the columns by hand.</p>}
          </div>
        </Section>

        {result?.program && <Preview program={result.program} />}

        {error && <p className="t-subhead" role="alert" style={{ color:'var(--c-danger)' }}>{error}</p>}
        <div style={stack(8)}>
          <Button full onClick={save} disabled={!result?.program || !name.trim() || saving}>{saving ? 'Importing' : 'Import program'}</Button>
          <Button variant="secondary" full onClick={() => onEdit(named())} disabled={!result?.program || saving}>Edit before saving</Button>
        </div>
      </div>
    </>
  )
}

// Phases → (weeks) → workouts → exercises, one phase open at a time.
// A phase split by week shows its weeks inside it, one week open at a time.
function Preview({ program }) {
  const [open, setOpen] = useState(0)
  const [openWeek, setOpenWeek] = useState(0)
  const groups = phaseGroups(program.phases)
  return (
    <Section title="Preview">
      <Card style={{ padding:'4px 16px' }}>
        {groups.map((g, i) => {
          const nWorkouts = g.phases.reduce((a, p) => a + p.workouts.length, 0)
          return (
            <div key={g.key} style={{ borderTop: i ? '1px solid var(--c-line)' : 'none' }}>
              <Disclosure open={open === i} onToggle={() => { setOpen(open === i ? -1 : i); setOpenWeek(0) }}>
                <span className="t-callout" style={{ fontWeight:600 }}>{g.name}</span>
                <span className="t-footnote c-2" style={{ display:'block', fontWeight:400 }}>{g.weeks} week{g.weeks !== 1 ? 's' : ''} · {nWorkouts} workout{nWorkouts !== 1 ? 's' : ''}</span>
              </Disclosure>
              {open === i && (g.phases.length === 1 ? (
                <div style={{ ...stack(16), paddingBottom:14 }}>
                  {g.phases[0].workouts.map(w => <WorkoutPreview key={w.id} workout={w} />)}
                </div>
              ) : (
                <div style={{ paddingLeft:12, paddingBottom:8 }}>
                  {g.phases.map((ph, k) => (
                    <div key={ph.id} style={{ borderTop: k ? '1px solid var(--c-line)' : 'none' }}>
                      <Disclosure open={openWeek === k} onToggle={() => setOpenWeek(openWeek === k ? -1 : k)}>
                        <span className="t-subhead" style={{ fontWeight:600 }}>{phaseLabel(ph)}</span>
                        <span className="t-footnote c-2" style={{ display:'block', fontWeight:400 }}>{ph.workouts.length} workout{ph.workouts.length !== 1 ? 's' : ''}</span>
                      </Disclosure>
                      {openWeek === k && (
                        <div style={{ ...stack(16), paddingBottom:14 }}>
                          {ph.workouts.map(w => <WorkoutPreview key={w.id} workout={w} />)}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )
        })}
      </Card>
    </Section>
  )
}

function WorkoutPreview({ workout }) {
  const labels = {}
  let letter = 0
  workout.exercises.forEach((ex, i) => {
    if (!ex.supersetId) return
    if (workout.exercises[i - 1]?.supersetId !== ex.supersetId) letter++
    const pos = workout.exercises.slice(0, i + 1).filter(e => e.supersetId === ex.supersetId).length
    labels[i] = `${String.fromCharCode(64 + letter)}${pos}`
  })
  return (
    <div style={stack(6)}>
      <span className="t-subhead" style={{ fontWeight:600 }}>{workout.name}</span>
      {workout.warmup && <span className="t-footnote c-2" style={{ fontWeight:400 }}>Warm-up: {workout.warmup.split('\n')[0]}</span>}
      {workout.exercises.map((ex, i) => (
        <div key={ex.id} style={{ display:'flex', gap:10, alignItems:'baseline' }}>
          <span className="t-footnote t-num" style={{ width:22, flexShrink:0, color:'var(--c-accent-text)' }}>{labels[i] || ''}</span>
          <span className="t-footnote" style={{ flex:1, minWidth:0 }}>{ex.name}</span>
          <span className="t-footnote c-2 t-num" style={{ flexShrink:0, fontWeight:400 }}>
            {prescriptionText(ex)}{ex.targetWeight != null ? ` @ ${ex.targetWeight}` : ''}{ex.targetRpe != null ? ` · RPE ${ex.targetRpe}` : ''}
          </span>
        </div>
      ))}
    </div>
  )
}
