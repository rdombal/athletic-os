// ─── Program import ───────────────────────────────────────────────────────────
// Turns a spreadsheet (CSV, TSV/pasted cells, Google Sheet export, .xlsx) into a
// Hale program: phases → workouts → exercises. No dependencies, no JSX, so it can
// be tested in Node.
//
// Flow:  text/rows → analyzeTable (find header + guess what each column is)
//        → buildProgram (rows + mapping → program, warnings, stats)
// The UI lets the person correct the column mapping, or ask Claude to guess it,
// and re-runs buildProgram.
//
// Layouts it understands:
//   • Long: one row per exercise, with Week / Day / Exercise / Sets / Reps ... columns
//   • Section rows: a row with just "Week 2" or "Day 1 – Upper" sets context for the rows below
//   • Merged cells: blank Week/Day cells inherit the value above
//   • Wide weeks: one row per exercise, one column per week ("Week 1", "Week 2" ...)
//     holding a prescription like "3x8 @ 135" or "4 x 5 RPE 8"
//   • Combined "Sets x Reps" column ("3x10", "4 x 6-8")

import { EXERCISE_LIBRARY } from './exercises'
import { planOf, planText } from './intervals.mjs'

// ─── Fields ───────────────────────────────────────────────────────────────────
export const FIELDS = [
  { key:'ignore',   label:'Ignore' },
  { key:'exercise', label:'Exercise' },
  { key:'week',     label:'Week' },
  { key:'day',      label:'Day / workout' },
  { key:'phase',    label:'Phase / block' },
  { key:'order',    label:'Order / superset' },
  { key:'sets',     label:'Sets' },
  { key:'reps',     label:'Reps' },
  { key:'setsReps', label:'Sets × reps' },
  { key:'rpe',      label:'RPE' },
  { key:'rir',      label:'RIR' },
  { key:'percent',  label:'% of max' },
  { key:'weight',   label:'Weight' },
  { key:'rest',     label:'Rest' },
  { key:'tempo',    label:'Tempo' },
  { key:'notes',    label:'Notes / cues' },
  { key:'weekly',   label:'One week (prescription)' },
]
const FIELD_KEYS = new Set(FIELDS.map(f => f.key))

// Header text → field. Checked in order; first hit wins.
const HEADER_RULES = [
  ['setsReps', /^(sets?\s*(x|×|\*|\/|by)\s*reps?|prescription|scheme|sets\s*and\s*reps)$/],
  ['weekly',   /^(w|wk|week)\s*\d+$/],
  ['phase',    /^(phase|block|meso|mesocycle|cycle|stage)\b/],
  ['week',     /^(w|wk|wks|week|weeks|week\s*#|week\s*number)$/],
  ['day',      /^(day|days|workout|session|training day|day name|workout name|session name|day\s*#)$/],
  ['order',    /^(order|#|no|label|ss|superset|pairing|sequence|seq|ex\s*#|exercise\s*#|letter|block letter)$/],
  ['exercise', /^(exercise|exercises|movement|movements|lift|lifts|exercise name|name|drill)$/],
  ['sets',     /^(sets?|# ?sets|set count|working sets|rounds)$/],
  ['reps',     /^(reps?|repetitions|rep range|target reps|reps\s*time|reps\s*duration|reps\s*distance|duration|time)$/],
  ['rpe',      /^(rpe|target rpe|effort|intensity rpe)$/],
  ['rir',      /^(rir|reps in reserve)$/],
  ['percent',  /^(%|% ?1rm|%\s*of\s*max|percent|percentage|intensity|% max)$/],
  ['weight',   /^(weight|load|wt|target wt|target weight|target load|lbs?|kg|kgs|weight lbs?|weight kg)$/],
  ['rest',     /^(rest|rest period|recovery|rest time|rest interval|rest between sets)$/],
  ['tempo',    /^(tempo)$/],
  ['notes',    /^(notes?|cues?|notes cues|coaching notes?|comments?|instructions?|description|coach notes?|details)$/],
]

const normHeader = (h) => String(h ?? '')
  .toLowerCase()
  .replace(/\(([^)]*)\)/g, (m, inner) => /^(lb|lbs|kg|kgs|s|sec|secs|min|mins|#)$/.test(inner.trim()) ? '' : ` ${inner} `)
  .replace(/[^a-z0-9%#×]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()

export function guessField(header) {
  const h = normHeader(header)
  if (!h) return 'ignore'
  for (const [key, re] of HEADER_RULES) if (re.test(h)) return key
  // Looser pass: a known word anywhere in the header
  if (/\bexercise|movement\b/.test(h)) return 'exercise'
  if (/\bnotes?\b|\bcues?\b/.test(h)) return 'notes'
  if (/\brest\b/.test(h)) return 'rest'
  if (/\brpe\b/.test(h)) return 'rpe'
  if (/\breps?\b/.test(h)) return 'reps'
  if (/\bsets?\b/.test(h)) return 'sets'
  if (/\bweight\b|\bload\b|\bwt\b/.test(h)) return 'weight'
  return 'ignore'
}

// ─── Reading files ────────────────────────────────────────────────────────────
// CSV / TSV / semicolon, with quoted fields, escaped quotes and newlines in quotes.
export function parseDelimited(text) {
  const src = String(text ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  const sample = src.split('\n').slice(0, 20).join('\n')
  const counts = ['\t', ',', ';'].map(ch => [ch, sample.split(ch).length - 1]).sort((a, b) => b[1] - a[1])
  const delim = counts[0][1] ? counts[0][0] : ','
  const rows = []
  let row = [], cell = '', inQ = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inQ) {
      if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++ } else inQ = false }
      else cell += ch
    } else if (ch === '"' && cell === '') inQ = true
    else if (ch === delim) { row.push(cell); cell = '' }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = '' }
    else cell += ch
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return tidyRows(rows)
}

function tidyRows(rows) {
  const out = rows.map(r => r.map(c => String(c ?? '').replace(/\s+/g, ' ').trim()))
  while (out.length && out[out.length - 1].every(c => !c)) out.pop()
  const width = Math.max(0, ...out.map(r => r.length))
  // Drop columns that are empty everywhere (trailing commas, spacer columns)
  const keep = []
  for (let c = 0; c < width; c++) if (out.some(r => r[c])) keep.push(c)
  return out.map(r => keep.map(c => r[c] ?? ''))
}

// Minimal .xlsx reader: unzips with the platform's DecompressionStream and reads
// shared strings + one sheet's cells. Returns { sheets:[names], rows } for the
// chosen sheet (first by default).
export async function readXlsx(arrayBuffer, sheetIndex = 0) {
  const files = await unzip(new Uint8Array(arrayBuffer))
  const text = (p) => files[p] ? new TextDecoder().decode(files[p]) : ''
  const shared = []
  for (const si of text('xl/sharedStrings.xml').match(/<si>[\s\S]*?<\/si>/g) || []) {
    shared.push(xmlDecode((si.match(/<t[^>]*>[\s\S]*?<\/t>/g) || []).map(t => t.replace(/<[^>]+>/g, '')).join('')))
  }
  const wb = text('xl/workbook.xml')
  const rels = text('xl/_rels/workbook.xml.rels')
  const sheets = [...wb.matchAll(/<sheet\b[^>]*>/g)].map(m => ({
    name: xmlDecode((m[0].match(/name="([^"]*)"/) || [])[1] || 'Sheet'),
    rid: (m[0].match(/r:id="([^"]*)"/) || [])[1],
  }))
  const target = (rid) => {
    const rel = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map(m => m[0]).find(r => r.includes(`Id="${rid}"`))
    const t = rel && (rel.match(/Target="([^"]*)"/) || [])[1]
    return t ? (t.startsWith('/') ? t.slice(1) : `xl/${t}`) : null
  }
  const pick = sheets[sheetIndex] || sheets[0]
  const path = (pick && target(pick.rid)) || 'xl/worksheets/sheet1.xml'
  const xml = text(path)
  const rows = []
  for (const r of xml.match(/<row\b[\s\S]*?<\/row>/g) || []) {
    const rowNum = parseInt((r.match(/<row\b[^>]*\br="(\d+)"/) || [])[1], 10) || rows.length + 1
    const cells = []
    for (const c of r.match(/<c\b[^>]*(?:\/>|>[\s\S]*?<\/c>)/g) || []) {
      const ref = (c.match(/\br="([A-Z]+)\d+"/) || [])[1]
      const col = ref ? colIndex(ref) : cells.length
      const type = (c.match(/\bt="([^"]*)"/) || [])[1]
      const v = (c.match(/<v>([\s\S]*?)<\/v>/) || [])[1]
      let val = ''
      if (type === 's') val = shared[parseInt(v, 10)] ?? ''
      else if (type === 'inlineStr') val = xmlDecode((c.match(/<t[^>]*>([\s\S]*?)<\/t>/) || [])[1] || '')
      else if (type === 'b') val = v === '1' ? 'TRUE' : 'FALSE'
      else if (v != null) val = xmlDecode(v)
      // Spreadsheet floats like 117.49999999 → 117.5
      if (!type || type === 'n') { const n = Number(val); if (val !== '' && Number.isFinite(n)) val = String(Math.round(n * 1000) / 1000) }
      cells[col] = val
    }
    rows[rowNum - 1] = Array.from(cells, x => x ?? '')
  }
  return { sheets: sheets.map(s => s.name), rows: tidyRows(Array.from(rows, r => r || [])) }
}

const colIndex = (letters) => letters.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1
const xmlDecode = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n)).replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCharCode(parseInt(n, 16))).replace(/&amp;/g, '&')

async function unzip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  // End of central directory: scan back for its signature
  let eocd = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  if (eocd < 0) throw new Error("That file doesn't look like an Excel workbook.")
  const count = dv.getUint16(eocd + 10, true)
  let p = dv.getUint32(eocd + 16, true)
  const out = {}
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break
    const method = dv.getUint16(p + 10, true)
    const csize = dv.getUint32(p + 20, true)
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true)
    const local = dv.getUint32(p + 42, true)
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen))
    p += 46 + nameLen + extraLen + commentLen
    if (!/^xl\/(sharedStrings|workbook)\.xml$|^xl\/_rels\/workbook\.xml\.rels$|^xl\/worksheets\/[^/]+\.xml$/.test(name)) continue
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true)
    const data = bytes.subarray(start, start + csize)
    if (method === 0) out[name] = data
    else if (method === 8) out[name] = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer())
  }
  return out
}

// ─── Value parsing ────────────────────────────────────────────────────────────
const EMPTY = /^(-+|–|—|n\/?a|none|x)?$/i
const isEmpty = (v) => EMPTY.test(String(v ?? '').trim())

export function parseWeek(v) {
  const s = String(v ?? '').trim()
  if (!s) return null
  const m = s.match(/(\d+)\s*(?:[-–to]+\s*(\d+))?/i)
  if (!m) return null
  const start = +m[1], end = m[2] ? +m[2] : start
  return end >= start ? { start, end } : { start, end: start }
}

const num = (v) => {
  const m = String(v ?? '').replace(/,/g, '').match(/-?\d+(?:\.\d+)?/)
  return m ? parseFloat(m[0]) : null
}

export function parseSets(v) {
  if (isEmpty(v)) return null
  const m = String(v).match(/(\d+)\s*(?:[-–]\s*(\d+))?/)
  if (!m) return null
  return { sets: +m[1], range: m[2] ? `${m[1]}-${m[2]}` : null }
}

// Keep reps as written when it carries meaning ("4/side", "8-12", "30s", "AMRAP");
// a plain number becomes a number.
export function parseReps(v) {
  if (isEmpty(v)) return null
  const s = String(v).trim().replace(/\s*reps?$/i, '').replace(/–/g, '-')
  if (/^\d+$/.test(s)) return parseInt(s, 10)
  return s
}

// Lower bound, so "8-9" → "8-9" is kept as text for display; returns number when single
export function parseRpe(v) {
  if (isEmpty(v)) return null
  const s = String(v).trim().replace(/^@\s*/, '').replace(/^rpe\s*/i, '').replace(/–/g, '-')
  if (/^\d+(\.\d+)?$/.test(s)) { const n = parseFloat(s); return n > 0 && n <= 10 ? n : null }
  if (/^\d+(\.\d+)?\s*-\s*\d+(\.\d+)?$/.test(s)) return s.replace(/\s+/g, '')
  return null
}

export function rirToRpe(v) {
  if (isEmpty(v)) return null
  const s = String(v).trim().replace(/–/g, '-')
  const m = s.match(/^(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?$/)
  if (!m) return null
  const a = 10 - parseFloat(m[1]), b = m[2] != null ? 10 - parseFloat(m[2]) : null
  return b == null ? a : `${Math.min(a, b)}-${Math.max(a, b)}`
}

export function parseWeight(v) {
  if (isEmpty(v)) return { weight: null }
  const s = String(v).trim()
  if (/%/.test(s)) return { weight: null, percent: s }
  if (/^(bw|bodyweight|body weight)$/i.test(s)) return { weight: null, note: 'Bodyweight' }
  const n = num(s)
  return { weight: n != null && n >= 0 ? n : null, unit: /kg/i.test(s) ? 'kg' : null }
}

// Seconds of rest, lower bound of a range. "3-4 min" → 180, "60s after each" → 60,
// "2:30" → 150, "90" → 90, "2" → 120. Text without a time → null.
export function parseRestSeconds(v) {
  if (isEmpty(v)) return null
  const s = String(v).toLowerCase()
  const clock = s.match(/(\d+):(\d{2})/)
  if (clock) return +clock[1] * 60 + +clock[2]
  const m = s.match(/(\d+(?:\.\d+)?)\s*(?:(?:-|–|to)\s*\d+(?:\.\d+)?)?\s*(seconds?|secs?|s\b|minutes?|mins?|m\b|')?/)
  if (!m) return null
  const n = parseFloat(m[1])
  const unit = m[2] || ''
  if (/^m|'/.test(unit)) return Math.round(n * 60)
  if (/^s/.test(unit)) return Math.round(n)
  return n <= 10 ? Math.round(n * 60) : Math.round(n)
}

// "3x8 @ 135", "4 x 6-8", "3x10/side @ RPE 8", "5x5 75%", "3 x 8 @8"
export function parsePrescription(v) {
  if (isEmpty(v)) return null
  const s = String(v).trim().replace(/–/g, '-')
  const out = {}
  const sx = s.match(/(\d+)\s*(?:x|×|\*)\s*(\d+(?:\s*-\s*\d+)?(?:\s*(?:s|sec|m)\b)?(?:\s*\/\s*(?:side|leg|arm|each))?|amrap|max)/i)
  if (sx) { out.sets = +sx[1]; out.reps = parseReps(sx[2].replace(/\s+/g, '')) }
  const rpe = s.match(/rpe\s*@?\s*(\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?)/i)
  if (rpe) out.rpe = parseRpe(rpe[1])
  const pct = s.match(/(\d+(?:\.\d+)?)\s*%/)
  if (pct) out.percent = `${pct[1]}%`
  const at = s.match(/@\s*(\d+(?:\.\d+)?)\s*(lbs?|kg|#)?(?!\s*%)/i)
  if (at && !rpe) {
    const n = parseFloat(at[1])
    if (!at[2] && n <= 10 && !pct) out.rpe = n
    else if (!pct || at.index !== pct.index) out.weight = n
  }
  if (!sx && !Object.keys(out).length) return null
  return out
}

// ─── Exercise matching ────────────────────────────────────────────────────────
const ABBR = [[/\bdb\b/g, 'dumbbell'], [/\bbb\b/g, 'barbell'], [/\bkb\b/g, 'kettlebell'], [/\brdl\b/g, 'romanian deadlift'],
  [/\bohp\b/g, 'overhead press'], [/\bsl\b/g, 'single leg'], [/\bsa\b/g, 'single arm'], [/\bdbs\b/g, 'dumbbells'],
  [/\bpullup\b/g, 'pull up'], [/\bchinup\b/g, 'chin up'], [/\bpushup\b/g, 'push up']]
const normName = (n) => {
  let s = String(n || '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim()
  for (const [re, rep] of ABBR) s = s.replace(re, rep)
  return s.split(' ').map(w => w.length >= 3 && /[^su]s$/.test(w) ? w.slice(0, -1) : w).join(' ')
}
const LIB = new Map(EXERCISE_LIBRARY.map(e => [normName(e.name), e]))
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60)

// Group from keywords when the library doesn't know the exercise
const GROUP_RULES = [
  ['Cardio',    /\b(bike|run|row erg|rower|sprint|ski erg|assault|jog|treadmill|sled push|incline walk)\b/],
  ['Core',      /\b(crunch|plank|dead ?bug|pallof|leg raise|knee raise|body saw|ab wheel|rollout|hollow|sit ?up|landmine rotation|woodchop|anti|v ?up|russian twist|suitcase|side bend)\b/],
  ['Legs',      /\b(squat|lunge|leg|calf|calves|rdl|romanian|deadlift|hip thrust|glute|hamstring|step ?up|split squat|good morning|nordic|adduct|abduct|tibialis|hack|back extension|hyperextension|jump|hop|bound|skater)\b/],
  ['Biceps',    /\b(curl)\b/],
  ['Triceps',   /\b(tricep|triceps|skull|pushdown|push down|kickback|dip|dips|close grip)\b/],
  ['Shoulders', /\b(lateral raise|y raise|overhead press|shoulder press|military|face pull|rear delt|reverse pec|upright row|arnold|delt|shrug)\b/],
  ['Back',      /\b(row|pulldown|pull down|pull ?up|chin ?up|lat|pullover)\b/],
  ['Chest',     /\b(bench|chest|fly|flye|pec|push ?up|press)\b/],
  ['Full Body', /\b(carry|clean|snatch|thruster|burpee|slam|throw|toss|swing|get ?up|farmer)\b/],
]
export function matchExercise(name) {
  const key = normName(name)
  // "Back Squat" / "Bench Press" → the library's "Barbell ..." entry
  const lib = LIB.get(key) || LIB.get(`barbell ${key}`)
  if (lib) return { exerciseId: lib.id, group: lib.group, libraryName: lib.name }
  const s = key
  // Leg curls are legs, not biceps
  let group = /\bleg curl|hamstring curl|nordic\b/.test(s) ? 'Legs' : null
  if (!group) for (const [g, re] of GROUP_RULES) if (re.test(s)) { group = g; break }
  // Stable id from the written name, so the same exercise in every week shares history
  return { exerciseId: `imp_${slug(key || name)}`, group: group || 'Other' }
}

// ─── Table analysis ───────────────────────────────────────────────────────────
// Find the header row (the first 15 rows, most recognised headers wins) and map columns.
export function analyzeTable(rows) {
  let best = { row: -1, score: 0, mapping: [] }
  const limit = Math.min(rows.length, 15)
  for (let r = 0; r < limit; r++) {
    const mapping = rows[r].map(guessField)
    const known = mapping.filter(f => f !== 'ignore')
    const score = known.length + (mapping.includes('exercise') ? 2 : 0) + (mapping.filter(f => f === 'weekly').length > 1 ? 2 : 0)
    if (score > best.score) best = { row: r, score, mapping }
  }
  const width = Math.max(0, ...rows.map(r => r.length))
  if (best.row < 0 || !best.mapping.includes('exercise')) {
    // No usable header: guess from content (first column with mostly words = exercise)
    const dataRows = rows.slice(best.row + 1)
    const mapping = guessByContent(dataRows, width, best.row >= 0 ? best.mapping : [])
    return { headerRow: best.row, mapping, columns: describeColumns(rows, best.row, mapping), confident: false }
  }
  const mapping = Array.from({ length: width }, (_, i) => best.mapping[i] || 'ignore')
  return { headerRow: best.row, mapping, suggestedName: titleAbove(rows, best.row), columns: describeColumns(rows, best.row, mapping), confident: best.score >= 4 }
}

function titleAbove(rows, headerRow) {
  for (let r = 0; r < headerRow; r++) {
    const filled = rows[r].filter(c => c && !isEmpty(c))
    if (filled.length === 1 && !SECTION_WEEK.test(filled[0]) && !DAY_HEADING.test(filled[0]) && filled[0].length <= 60) return filled[0]
  }
  return ''
}

function guessByContent(rows, width, seed) {
  const mapping = Array.from({ length: width }, (_, i) => seed[i] || 'ignore')
  const col = (i) => rows.map(r => r[i]).filter(Boolean)
  let exCol = -1, bestWordy = 0
  for (let i = 0; i < width; i++) {
    const vals = col(i)
    if (!vals.length) continue
    const wordy = vals.filter(v => /[a-z]{3,}/i.test(v) && !/^(day|week)\b/i.test(v)).length / vals.length
    const avgLen = vals.reduce((a, v) => a + v.length, 0) / vals.length
    const score = wordy * (avgLen < 60 ? 1 : 0.5)
    if (score > bestWordy && mapping[i] === 'ignore') { bestWordy = score; exCol = i }
  }
  if (exCol >= 0) mapping[exCol] = 'exercise'
  for (let i = 0; i < width; i++) {
    if (mapping[i] !== 'ignore') continue
    const vals = col(i)
    if (!vals.length) continue
    if (vals.every(v => /^\d+\s*(x|×)\s*\S+/i.test(v))) mapping[i] = 'setsReps'
    else if (vals.every(v => /^(day|workout|session)\b/i.test(v))) mapping[i] = 'day'
    else if (vals.every(v => /^(week|wk)?\s*\d+$/i.test(v)) && i < exCol) mapping[i] = mapping.includes('week') ? 'ignore' : 'week'
  }
  return mapping
}

function describeColumns(rows, headerRow, mapping) {
  const data = rows.slice(headerRow + 1)
  return mapping.map((field, i) => ({
    index: i,
    header: headerRow >= 0 ? (rows[headerRow][i] || `Column ${i + 1}`) : `Column ${i + 1}`,
    field,
    sample: data.map(r => r[i]).filter(v => v && !isEmpty(v)).slice(0, 3),
  }))
}

// ─── Build the program ────────────────────────────────────────────────────────
const uid = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16) })
const WARMUP = /^(warm[\s-]?ups?|prep|activation|general warm)\b/i
const DAY_HEADING = /^(day|workout|session)\b|\b(day|workout|session|upper|lower|push|pull|legs|full body)\b/i
const SECTION_WEEK = /^(?:week|wk)\s*(\d+)(?:\s*[-–to]+\s*(\d+))?\b/i

export function buildProgram(rows, { headerRow = -1, mapping = [], name = '' } = {}) {
  const warnings = []
  const col = (field) => mapping.indexOf(field)
  const C = Object.fromEntries(FIELDS.map(f => [f.key, col(f.key)]))
  if (C.exercise < 0) return { program: null, warnings: ['Pick which column holds the exercise names.'], stats: null }

  // Week number for each "weekly" column, from its header
  const weeklyCols = mapping.map((f, i) => f === 'weekly' ? i : -1).filter(i => i >= 0)
    .map((i, n) => ({ i, week: parseWeek(headerRow >= 0 ? rows[headerRow][i] : '')?.start ?? n + 1 }))

  // 1. Flatten to one record per exercise per week, carrying context down
  const records = []
  let ctx = { week: null, day: null, phase: null }
  for (let r = 0; r < headerRow; r++) {
    const filled = rows[r].filter(c => c && !isEmpty(c))
    if (filled.length !== 1) continue
    const wk = filled[0].match(SECTION_WEEK)
    if (wk) ctx = { ...ctx, week: { start: +wk[1], end: wk[2] ? +wk[2] : +wk[1] } }
    else if (DAY_HEADING.test(filled[0]) && filled[0].length < 40) ctx = { ...ctx, day: filled[0] }
  }
  let skipped = 0
  const get = (r, k) => (C[k] >= 0 ? (r[C[k]] ?? '') : '')
  for (let r = headerRow + 1; r < rows.length; r++) {
    const row = rows[r]
    const filled = row.filter(c => c && !isEmpty(c))
    if (!filled.length) continue
    // Repeated header rows (common when each week is its own block)
    if (row.map(guessField).filter((f, i) => f !== 'ignore' && f === mapping[i]).length >= 3) continue

    const exName = get(row, 'exercise').replace(/^\d{1,2}[.)]\s+/, '')
    // Section heading: a single filled cell and no prescription → week/day/phase context.
    // In the exercise column it only counts when it reads like a heading ("Day 1", "Week 3").
    if (filled.length === 1 && !get(row, 'sets') && !get(row, 'reps') && !get(row, 'setsReps')) {
      const t = filled[0]
      const inExerciseCol = exName === t
      const wk = t.match(SECTION_WEEK)
      if (wk) { ctx = { ...ctx, week: { start: +wk[1], end: wk[2] ? +wk[2] : +wk[1] }, day: null }; continue }
      if (/^(phase|block|meso|mesocycle|cycle)\b/i.test(t)) { ctx = { ...ctx, phase: t, day: null }; continue }
      if (!inExerciseCol || DAY_HEADING.test(t) || /^[^a-z]{4,}$/.test(t)) { ctx = { ...ctx, day: t }; continue }
    }
    // Columns filled on this row override, blanks inherit (merged cells)
    if (C.week >= 0 && get(row, 'week')) { const w = parseWeek(get(row, 'week')); if (w) ctx = { ...ctx, week: w } }
    if (C.phase >= 0 && get(row, 'phase')) ctx = { ...ctx, phase: get(row, 'phase') }
    if (C.day >= 0 && get(row, 'day')) ctx = { ...ctx, day: get(row, 'day') }
    if (!exName || isEmpty(exName)) { skipped++; continue }

    const base = {
      row: r + 1, name: exName, order: get(row, 'order'), notes: get(row, 'notes'),
      restText: get(row, 'rest'), tempo: get(row, 'tempo'), repsText: get(row, 'reps'), setsText: get(row, 'sets'),
      week: ctx.week, day: ctx.day, phase: ctx.phase,
      sets: parseSets(get(row, 'sets')), reps: parseReps(get(row, 'reps')),
      rpe: C.rpe >= 0 ? parseRpe(get(row, 'rpe')) : C.rir >= 0 ? rirToRpe(get(row, 'rir')) : null,
      ...parseWeight(get(row, 'weight')),
    }
    if (C.percent >= 0 && !isEmpty(get(row, 'percent'))) base.percent = get(row, 'percent')
    if (C.setsReps >= 0) {
      const p = parsePrescription(get(row, 'setsReps'))
      if (p) {
        if (p.sets && !base.sets) base.sets = { sets: p.sets }
        if (p.reps != null && base.reps == null) base.reps = p.reps
        if (p.rpe != null && base.rpe == null) base.rpe = p.rpe
        if (p.weight != null && base.weight == null) base.weight = p.weight
        if (p.percent && !base.percent) base.percent = p.percent
      }
    }
    if (weeklyCols.length) {
      for (const { i, week } of weeklyCols) {
        const p = parsePrescription(row[i])
        if (!p) continue
        records.push({ ...base, week: { start: week, end: week },
          sets: p.sets ? { sets: p.sets } : base.sets, reps: p.reps ?? base.reps,
          rpe: p.rpe ?? base.rpe, weight: p.weight ?? base.weight, percent: p.percent || base.percent })
      }
    } else records.push(base)
  }
  if (!records.length) return { program: null, warnings: ['No exercises found. Check which column holds the exercise names.'], stats: null }

  // 2. Group: phase → week → day, keeping first-seen order
  const hasWeeks = records.some(x => x.week)
  const hasPhases = records.some(x => x.phase)
  const phaseKeys = []
  const byPhase = new Map()
  for (const x of records) {
    const pk = x.phase || (hasWeeks ? '' : 'Program')
    if (!byPhase.has(pk)) { byPhase.set(pk, new Map()); phaseKeys.push(pk) }
    const weeks = byPhase.get(pk)
    const wk = x.week ? `${x.week.start}-${x.week.end}` : '0-0'
    if (!weeks.has(wk)) weeks.set(wk, { week: x.week, days: new Map() })
    const days = weeks.get(wk).days
    const dk = x.day || 'Workout'
    if (!days.has(dk)) days.set(dk, [])
    days.get(dk).push(x)
  }

  // 3. Turn grouped rows into phases
  const phases = []
  for (const pk of phaseKeys) {
    const weekBlocks = [...byPhase.get(pk).values()].sort((a, b) => (a.week?.start ?? 0) - (b.week?.start ?? 0))
    // Each week becomes its own phase unless consecutive weeks are identical
    const runs = []
    for (const wb of weekBlocks) {
      const workouts = [...wb.days.entries()].map(([day, xs]) => buildWorkout(day, xs, warnings))
      const sig = signature(workouts)
      const last = runs[runs.length - 1]
      const contiguous = last && wb.week && last.end != null && wb.week.start === last.end + 1
      if (last && last.sig === sig && contiguous) { last.end = wb.week.end; continue }
      runs.push({ sig, workouts, start: wb.week?.start ?? null, end: wb.week?.end ?? null })
    }
    for (const run of runs) {
      const weeks = run.start != null ? run.end - run.start + 1 : 4
      const weekLabel = run.start == null ? '' : run.start === run.end ? `Week ${run.start}` : `Weeks ${run.start}–${run.end}`
      const phaseName = pk && pk !== 'Program'
        ? (runs.length > 1 && weekLabel ? `${pk} · ${weekLabel}` : pk)
        : (weekLabel || 'Phase 1')
      // A named phase split into weeks keeps its name as `block`, so screens can show
      // one phase with its weeks inside instead of one phase per week
      const block = pk && pk !== 'Program' && runs.length > 1 && weekLabel ? pk : null
      const prefix = !hasPhases && weekLabel ? `${weekLabel} · ` : (runs.length > 1 && weekLabel ? `${weekLabel} · ` : '')
      phases.push({
        id: uid(), name: phaseName, weeks,
        ...(block ? { block } : {}),
        ...(run.start != null ? { weekStart: run.start } : {}),
        workouts: run.workouts.map(w => ({ ...w, id: uid(), name: `${prefix}${w.name}` })),
      })
    }
  }

  // 4. Warnings about gaps
  const weekNums = [...new Set(records.filter(x => x.week).flatMap(x => range(x.week.start, x.week.end)))].sort((a, b) => a - b)
  if (weekNums.length) {
    if (weekNums[0] > 1) warnings.unshift(`Starts at Week ${weekNums[0]}. Weeks 1–${weekNums[0] - 1} aren't in the file.`)
    const gaps = []
    for (let w = weekNums[0]; w <= weekNums[weekNums.length - 1]; w++) if (!weekNums.includes(w)) gaps.push(w)
    if (gaps.length) warnings.push(`No rows for week${gaps.length > 1 ? 's' : ''} ${gaps.join(', ')}.`)
    // A day that appears in most weeks but is missing from one
    const dayWeeks = new Map()
    for (const x of records) if (x.week && x.day) { if (!dayWeeks.has(x.day)) dayWeeks.set(x.day, new Set()); dayWeeks.get(x.day).add(x.week.start) }
    const weekStarts = [...new Set(records.filter(x => x.week).map(x => x.week.start))]
    for (const [day, set] of dayWeeks) {
      const missing = weekStarts.filter(w => !set.has(w))
      if (missing.length && missing.length < weekStarts.length / 2) warnings.push(`${day} is missing from week ${missing.join(', ')}.`)
    }
  }
  if (skipped) warnings.push(`${skipped} row${skipped > 1 ? 's' : ''} had no exercise name and ${skipped > 1 ? 'were' : 'was'} skipped.`)

  const program = { id: uid(), name: name.trim() || 'Imported program', phases }
  return { program, warnings, stats: programStats(program) }
}

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i)

// A warm-up row → display lines: a title ("Mobility Flow · 6 min"), then one line per
// movement. Notes often hold a comma list of drills, so each drill gets its own line.
// Sentences that only repeat context shown elsewhere (phase name, "Week 3") are dropped.
const normText = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

// Warm-up note text → one line per drill. Sentences that only repeat context shown
// elsewhere (a phase header like "Phase 1: Base Camp (Weeks 1-4)", "Week 3") are dropped.
function noteLines(note, context = []) {
  const ctx = context.filter(Boolean).map(c => normText(c).replace(/ week \d+$/, ''))
  const out = []
  const sentences = String(note || '').split(/(?<=[.!])\s+(?=[A-Z0-9])/).map(t => t.trim().replace(/\.$/, '')).filter(Boolean)
  for (const t of sentences) {
    const n = normText(t)
    if (/^(week|wk)\s*\d+$/.test(n)) continue
    if (/\((weeks?|wks?)\s*\d+\s*[-–]\s*\d+\)$/i.test(t)) continue
    if (ctx.some(c => c && (n === c || c.includes(n) || n.endsWith(c)))) continue
    const parts = t.split(/,\s*/)
    if (parts.length >= 3 && !t.includes(':') && parts.every(p => p.length <= 50)) out.push(...parts.map(p => p.replace(/^[a-z]/, c => c.toUpperCase())))
    else out.push(t)
  }
  return out
}

// A warm-up row → display lines: a title ("Mobility Flow · 6 min"), then one line per drill
function warmupLines(x) {
  const name = x.name.replace(WARMUP, '').replace(/^[\s:–-]+/, '') || x.name
  const dur = /\b(min|mins|minutes?|sec|s)\b|^\d+\s*(m|s)$/i.test(x.repsText || '') ? x.repsText : ''
  return [dur ? `${name} · ${dur}` : name, ...noteLines(x.notes, [x.phase, x.day])]
}

// A stored warm-up → { title, steps } for display. Handles warm-ups saved by older
// imports as one long line ("Mobility Flow. Phase 1 ... 90/90 hip switches, ...").
// Session-length and "busy day" tips are split out so they read as notes, not drills.
export function warmupSteps(text, context = []) {
  let lines = String(text || '').split('\n').map(l => l.trim()).filter(Boolean)
  if (lines.length === 1 && /[.!]\s/.test(lines[0])) {
    const [first, ...rest] = lines[0].split(/(?<=[.!])\s+(?=[A-Z0-9])/)
    lines = [first.replace(/\.$/, ''), ...noteLines(rest.join(' '), context)]
  }
  const [title = 'Warmup', ...body] = lines
  const isTip = l => /^(session\b|busy day|short on time|lighter week|test week)/i.test(l)
  return { title, steps: body.filter(l => !isTip(l)), tips: body.filter(isTip) }
}

function buildWorkout(dayName, rows, warnings) {
  const workout = { name: cleanDay(dayName), exercises: [] }
  if (/optional/i.test(dayName)) workout.optional = true
  const warm = []
  for (const x of rows) {
    if (WARMUP.test(x.order) || WARMUP.test(x.name)) {
      warm.push(x)
      continue
    }
    workout.exercises.push(buildExercise(x))
  }
  if (warm.length) workout.warmup = warm.flatMap(warmupLines).join('\n')
  if (workout.exercises.some(e => e.targetRpe != null)) workout.useRpe = true
  linkSupersets(workout.exercises, rows.filter(x => !(WARMUP.test(x.order) || WARMUP.test(x.name))))
  return workout
}

const cleanDay = (d) => {
  let s = String(d || 'Workout').replace(/\s*\(optional\)\s*/i, ' (optional)').trim()
  if (/[A-Z]{3}/.test(s) && !/[a-z]/.test(s)) s = s.toLowerCase().replace(/(^|[\s(\-/])([a-z])/g, (m, a, b) => a + b.toUpperCase())
  return s
}

// Timed blocks. "AMRAP 16: Ski Erg" / "EMOM 12 - Rower" in the name, or a duration in the
// Sets column ("6 min" = rotate the group for 6 minutes), make the exercise part of a block
// done against the clock rather than in counted sets.
const TIMED_NAME = /^(amrap|emom)\s*(\d+(?:\.\d+)?)\s*(?:min(?:ute)?s?|')?\s*[:\-–]\s*(.+)$/i
const TIMED_SETS = /^(\d+(?:\.\d+)?)\s*(?:min(?:ute)?s?|')$/i
function timedOf(x) {
  const n = String(x.name || '').match(TIMED_NAME)
  if (n) return { timed: { format: n[1].toLowerCase(), minutes: +n[2] }, name: n[3].trim() }
  const t = String(x.setsText || '').trim().match(TIMED_SETS)
  if (t) return { timed: { format: /density/i.test(x.notes || '') ? 'density' : 'amrap', minutes: +t[1] }, name: x.name }
  return null
}
export const TIMED_LABEL = { amrap: 'AMRAP', emom: 'EMOM', density: 'Density block' }
// "Density block · 6 min" / "AMRAP · 16 min"
export function timedLabel(t) { return t ? `${TIMED_LABEL[t.format] || 'Timed'} · ${t.minutes} min` : '' }
// Shown wherever a program lists an exercise: "AMRAP · 16 min · 15 cal" or "3 × 8"
export function prescriptionText(ex) {
  if (ex.timed) return `${timedLabel(ex.timed)}${ex.timed.format === 'emom' ? `, ${ex.sets || 1} rounds` : ''} · ${ex.targetReps ?? ''}`
  const plan = planOf(ex)
  if (plan) return planText(plan)
  return `${ex.sets || 3} × ${ex.targetReps || 8}`
}

function buildExercise(x) {
  const t = timedOf(x)
  if (t) x = { ...x, name: t.name }
  const m = matchExercise(x.name)
  const restSeconds = parseRestSeconds(x.restText)
  const notes = []
  if (x.notes) notes.push(x.notes)
  if (x.sets?.range) notes.push(`${x.sets.range} sets`)
  if (x.percent) notes.push(`@ ${String(x.percent).replace(/^@\s*/, '')}${/1rm|max/i.test(x.percent) ? '' : ' of max'}`)
  if (x.tempo) notes.push(`Tempo ${x.tempo}`)
  if (x.note) notes.push(x.note)
  // Plain times ("90s", "3-4 min", "60s, alternate B1/B2") become the rest timer;
  // anything with more to say ("during main-lift rest") stays as a note
  const plainRest = /^[~\d.\s\-–:]+(s|sec|secs|seconds|m|min|mins|minutes|')?\.?\s*(,\s*alternate\b.*)?$/i
  if (x.restText && !isEmpty(x.restText) && !(restSeconds && plainRest.test(x.restText.trim()))) notes.push(`Rest: ${x.restText}`)
  const ex = {
    id: uid(),
    exerciseId: m.exerciseId,
    name: x.name,
    group: m.group,
    sets: x.sets?.sets || 3,
    targetReps: x.reps ?? 8,
    notes: notes.join(' · '),
  }
  if (t) {
    ex.timed = t.timed
    // An AMRAP has no set count: one logged block (however many rounds) completes it
    ex.sets = t.timed.format === 'emom' ? (x.sets?.sets || 1) : 1
  }
  if (x.reps == null) ex.repsDefaulted = true
  if (x.rpe != null) { ex.targetRpe = x.rpe; ex.useRpe = true }
  if (x.weight != null) ex.targetWeight = x.weight
  if (restSeconds) ex.restSeconds = restSeconds
  ex._order = x.order
  ex._restText = x.restText
  return ex
}

// Order labels → supersets the app understands (shared supersetId on neighbours).
// A1/A2, B1/B2 → pairs. "A" + "A+" (done during A's rest) → pair with no pause between.
// The same non-numeric label on neighbouring rows → grouped.
function linkSupersets(exercises) {
  const letterOf = (o) => {
    const m = String(o || '').trim().match(/^([A-Za-z])\s*(\d+|\+|[a-z])?$/)
    return m ? m[1].toUpperCase() : null
  }
  const keyOf = (o) => {
    const s = String(o || '').trim()
    if (!s || /^\d+$/.test(s) || /^primer$/i.test(s)) return null
    return letterOf(s) || s.toLowerCase()
  }
  let i = 0
  while (i < exercises.length) {
    const k = keyOf(exercises[i]._order)
    let j = i
    while (k && j + 1 < exercises.length && keyOf(exercises[j + 1]._order) === k) j++
    if (j > i) {
      const id = uid()
      const members = exercises.slice(i, j + 1)
      const duringRest = members.slice(1).some(e => /during|between sets of|while resting/i.test(e._restText || '') || /\+$/.test(String(e._order).trim()))
      const firstRest = members[0].restSeconds
      const between = duringRest ? 0 : (firstRest != null ? firstRest : 30)
      for (const e of members) { e.supersetId = id; e.supersetRest = between }
      // Rest after a full round: the first exercise's rest, applied to the group
      if (firstRest) for (const e of members) e.restSeconds = firstRest
    }
    i = j + 1
  }
  // A timed block applies to its whole group; rest timers and "rotate D1-D3" notes don't apply
  const byGroup = {}
  for (const e of exercises) if (e.supersetId) (byGroup[e.supersetId] ||= []).push(e)
  for (const members of Object.values(byGroup)) {
    const t = members.find(e => e.timed)?.timed
    if (!t) continue
    const sets = members.find(e => e.timed)?.sets || 1
    for (const e of members) { e.timed = t; e.sets = sets; e.supersetRest = 0 }
  }
  for (const e of exercises) {
    if (!e.timed) continue
    delete e.restSeconds
    e.notes = (e.notes || '').split(' · ').filter(n => !/^Rest:/.test(n)).join(' · ')
  }
  for (const e of exercises) { delete e._order; delete e._restText }
}

function signature(workouts) {
  return JSON.stringify(workouts.map(w => [w.name, w.warmup || '', w.exercises.map(e =>
    [e.name, e.sets, e.targetReps, e.targetRpe ?? '', e.targetWeight ?? '', e.notes, e.restSeconds ?? '', e.supersetRest ?? '', !!e.supersetId])]))
}

// Consecutive phases that share a `block` read as one phase with weeks inside
export function phaseGroups(phases) {
  const groups = []
  for (const ph of phases || []) {
    const last = groups[groups.length - 1]
    if (ph.block && last && last.block === ph.block) last.phases.push(ph)
    else groups.push({ key: ph.id, block: ph.block || null, name: ph.block || ph.name, phases: [ph] })
  }
  return groups.map(g => ({ ...g, weeks: g.phases.reduce((a, p) => a + (p.weeks || 0), 0) }))
}

// A phase's own label inside its group: "Week 2" rather than "Phase 1 · Week 2"
export function phaseLabel(ph) {
  return ph.block && ph.name?.startsWith(`${ph.block} · `) ? ph.name.slice(ph.block.length + 3) : ph.name
}

export function programStats(program) {
  const workouts = program.phases.flatMap(p => p.workouts)
  const exercises = workouts.flatMap(w => w.exercises)
  return {
    phases: phaseGroups(program.phases).length,
    weeks: program.phases.reduce((a, p) => a + (p.weeks || 0), 0),
    workouts: workouts.length,
    exercises: exercises.length,
    uniqueExercises: new Set(exercises.map(e => e.exerciseId)).size,
    withWeight: exercises.filter(e => e.targetWeight != null).length,
    withRpe: exercises.filter(e => e.targetRpe != null).length,
    supersets: new Set(exercises.map(e => e.supersetId).filter(Boolean)).size,
    warmups: workouts.filter(w => w.warmup).length,
    repsDefaulted: exercises.filter(e => e.repsDefaulted).length,
  }
}

// Strip import-only flags before saving
export function finalizeProgram(program) {
  return {
    ...program,
    phases: program.phases.map(p => ({ ...p, workouts: p.workouts.map(w => ({ ...w,
      exercises: w.exercises.map(({ repsDefaulted, ...e }) => e) })) })),
  }
}

// One call for the common path
export function importFromRows(rows, name) {
  const analysis = analyzeTable(rows)
  return { analysis, ...buildProgram(rows, { ...analysis, name }) }
}

// ─── Claude fallback for odd layouts ──────────────────────────────────────────
export function mappingPrompt(rows) {
  const preview = rows.slice(0, 25).map((r, i) => `${i}: ${r.map(c => JSON.stringify(c.slice(0, 60))).join(', ')}`).join('\n')
  return `You are mapping a workout program spreadsheet into columns an app understands.
Rows are shown as "rowIndex: cells". Find the header row (or -1 if there is none) and say what each column holds.

Allowed fields: ${FIELDS.map(f => f.key).join(', ')}.
- exercise: exercise names. day: day/workout/session name. week: week number. phase: block or phase name.
- order: order or superset labels like A1, B2, A+. sets, reps, rpe, rir, weight, rest, tempo, notes as named.
- percent: % of 1RM. setsReps: one cell like "3x8". weekly: a column that is one week's prescription like "3x8 @135" (wide layouts).
- ignore: anything else.

Spreadsheet:
${preview}

Reply with JSON only, no prose: {"headerRow": <number>, "mapping": [<one field per column, in column order>]}`
}

export function parseMappingReply(text, width) {
  const m = String(text || '').match(/\{[\s\S]*\}/)
  if (!m) return null
  try {
    const j = JSON.parse(m[0])
    if (!Array.isArray(j.mapping)) return null
    const mapping = Array.from({ length: width }, (_, i) => FIELD_KEYS.has(j.mapping[i]) ? j.mapping[i] : 'ignore')
    if (!mapping.includes('exercise')) return null
    return { headerRow: Number.isInteger(j.headerRow) ? j.headerRow : -1, mapping }
  } catch { return null }
}

// Google Sheets share link → the CSV export URL the server route fetches
export function sheetsExportUrl(link) {
  let u
  try { u = new URL(String(link).trim()) } catch { return null }
  if (u.hostname !== 'docs.google.com') return null
  const gid = (u.hash.match(/gid=(\d+)/) || [])[1] || u.searchParams.get('gid')
  const pub = u.pathname.match(/^\/spreadsheets\/d\/e\/([\w-]+)/)
  if (pub) return `https://docs.google.com/spreadsheets/d/e/${pub[1]}/pub?output=csv${gid ? `&gid=${gid}` : ''}`
  const id = (u.pathname.match(/^\/spreadsheets\/d\/([\w-]+)/) || [])[1]
  if (!id) return null
  return `https://docs.google.com/spreadsheets/d/${id}/export?format=csv${gid ? `&gid=${gid}` : ''}`
}
