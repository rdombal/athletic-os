import { supabase } from './supabase'

// ─── Profile ──────────────────────────────────────────────────────────────────
export async function getProfile(userId) {
  // maybeSingle: a brand-new user has no row yet. Return null (not a filled-in
  // default) so the app can tell they're new and show onboarding.
  const { data } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle()
  return data || null
}

export async function saveProfile(userId, profile) {
  await supabase.from('profiles').upsert({ id: userId, ...profile, updated_at: new Date().toISOString() })
}

// ─── Pantry ───────────────────────────────────────────────────────────────────
const DEFAULT_PANTRY = ['Ground beef','Chicken','Rice','Eggs','Greek yogurt','Potatoes','Cheese','Bread']

export async function getPantry(userId) {
  const { data } = await supabase.from('pantry').select('ingredients').eq('user_id', userId).maybeSingle()
  return data?.ingredients || DEFAULT_PANTRY
}

export async function savePantry(userId, ingredients) {
  const { data } = await supabase.from('pantry').select('id').eq('user_id', userId).maybeSingle()
  if (data) {
    await supabase.from('pantry').update({ ingredients, updated_at: new Date().toISOString() }).eq('user_id', userId)
  } else {
    await supabase.from('pantry').insert({ user_id: userId, ingredients })
  }
}

// ─── Taste memory ─────────────────────────────────────────────────────────────
export async function getTasteMemory(userId) {
  const { data } = await supabase.from('taste_memory').select('data').eq('user_id', userId).maybeSingle()
  return data?.data || {}
}

export async function updateTasteMemory(userId, patch) {
  const current = await getTasteMemory(userId)
  const next = { ...current }
  if (patch.savedIngredients) next.savedIngredients = [...(current.savedIngredients||[]), ...patch.savedIngredients].slice(-30)
  if (patch.vibes) next.vibes = [...(current.vibes||[]), ...patch.vibes].slice(-20)
  if (patch.efforts) next.efforts = [...(current.efforts||[]), ...patch.efforts].slice(-10)
  if (patch.meals) next.meals = [...(current.meals||[]), ...patch.meals].slice(-20)
  const { data } = await supabase.from('taste_memory').select('id').eq('user_id', userId).maybeSingle()
  if (data) {
    await supabase.from('taste_memory').update({ data: next, updated_at: new Date().toISOString() }).eq('user_id', userId)
  } else {
    await supabase.from('taste_memory').insert({ user_id: userId, data: next })
  }
  return next
}

// ─── Saved items ──────────────────────────────────────────────────────────────
export async function getSavedItems(userId) {
  const { data } = await supabase.from('saved_items').select('*').eq('user_id', userId).order('created_at', { ascending: false })
  return data || []
}

export async function addSavedItem(userId, item) {
  const { data } = await supabase.from('saved_items').insert({
    user_id: userId, label: item.label, text: item.text, type: item.type
  }).select().single()
  return data
}

export async function deleteSavedItem(id) {
  await supabase.from('saved_items').delete().eq('id', id)
}

// ─── Daily cache ──────────────────────────────────────────────────────────────
export async function getDailyCache(userId, cacheKey) {
  const today = new Date().toDateString()
  const { data } = await supabase.from('daily_cache').select('data, date').eq('user_id', userId).eq('cache_key', cacheKey).maybeSingle()
  if (data && data.date === today) return data.data
  return null
}

export async function setDailyCache(userId, cacheKey, cacheData) {
  const today = new Date().toDateString()
  await supabase.from('daily_cache').upsert({
    user_id: userId, cache_key: cacheKey, data: cacheData, date: today, updated_at: new Date().toISOString()
  }, { onConflict: 'user_id,cache_key' })
}

// ─── Lift programs ────────────────────────────────────────────────────────────

// Normalize a program to ensure all fields exist regardless of when it was created
function normalizeProgram(p) {
  return {
    ...p,
    name: p.name || 'Untitled program',
    phases: (p.phases || []).map(ph => ({
      ...ph,
      id: ph.id || Math.random().toString(36).slice(2,9),
      name: ph.name || 'Phase',
      weeks: ph.weeks || 4,
      workouts: (ph.workouts || []).map(w => ({
        ...w,
        id: w.id || Math.random().toString(36).slice(2,9),
        name: w.name || 'Workout',
        exercises: (w.exercises || []).map(ex => ({
          ...ex,
          id: ex.id || Math.random().toString(36).slice(2,9),
          // exerciseId must be STABLE across loads and match how sessions store it
          // (normalizeSession falls back to name), so progress/history can match.
          exerciseId: ex.exerciseId || ex.exercise_id || ex.id || ex.name,
          name: ex.name || 'Exercise',
          sets: ex.sets || 3,
          // Accept snake_case keys from hand-written SQL inserts
          targetReps: ex.targetReps || ex.target_reps || 8,
          targetRpe: ex.targetRpe || ex.target_rpe || null,
          notes: ex.notes || ex.note || '',
          group: ex.group || 'Other',
        }))
      }))
    }))
  }
}

// Normalize a session to ensure exercises and sets always exist
function normalizeSession(s) {
  return {
    ...s,
    date: s.logged_at || s.date,
    workout_name: s.workout_name || s.workoutName || 'Session',
    exercises: (s.exercises || []).map(ex => ({
      ...ex,
      exerciseId: ex.exerciseId || ex.id || ex.name,
      name: ex.name || 'Exercise',
      sets: (ex.sets || []).filter(Boolean).map(set => ({
        weight: parseFloat(set.weight) || 0,
        reps: parseInt(set.reps) || 0,
        ...(parseFloat(set.rpe) ? { rpe: parseFloat(set.rpe) } : {}),
        ...(set.secs > 0 ? { secs: set.secs } : {}),   // interval rounds
      }))
    }))
  }
}

export async function getPrograms(userId) {
  const { data, error } = await supabase.from('lift_programs').select('*').eq('user_id', userId).order('created_at', { ascending: false })
  if (error) console.error('getPrograms error:', error)
  return (data || []).map(normalizeProgram)
}

export async function saveProgram(userId, program) {
  const { id, ...rest } = program
  const { data, error } = await supabase
    .from('lift_programs')
    .upsert({ id, user_id: userId, ...rest, updated_at: new Date().toISOString() }, { onConflict: 'id' })
    .select()
    .single()
  if (error) console.error('saveProgram error:', error)
  return data || program
}

export async function deleteProgram(programId) {
  await supabase.from('lift_programs').delete().eq('id', programId)
}

// ─── Lift sessions ────────────────────────────────────────────────────────────
export async function getSessions(userId, programId) {
  let query = supabase.from('lift_sessions').select('*').eq('user_id', userId).order('logged_at', { ascending: false })
  if (programId) query = query.eq('program_id', programId)
  const { data, error } = await query
  if (error) {
    console.error('getSessions error:', error)
    // Throw: an empty list would read as "no history" and make every lift a first.
    throw error
  }
  return (data || []).map(normalizeSession)
}

export async function saveSession(userId, session) {
  const { data, error } = await supabase.from('lift_sessions').insert({
    user_id: userId,
    program_id: session.programId,
    phase_id: session.phaseId,
    workout_id: session.workoutId,
    workout_name: session.workoutName,
    exercises: session.exercises,
  }).select().single()
  if (error) {
    console.error('saveSession failed:', error.message, error.details || '')
    // Throw so the UI can show a retry path instead of silently losing the workout.
    throw error
  }
  return data
}
