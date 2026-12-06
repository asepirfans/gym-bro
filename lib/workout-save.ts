export const WORKOUT_CLOCK_SKEW_MS = 5 * 60 * 1000
export const MAX_WORKOUT_DURATION_MINUTES = 1_000_000
export const MAX_WEIGHT_KG = 99_999_999.99

function calcElapsedSeconds(startedAt: Date, now: number) {
  const start = startedAt.getTime()
  return Number.isFinite(start) ? Math.max(0, Math.floor((now - start) / 1000)) : 0
}

function calcRemainingRestSeconds(endsAt: number, now: number) {
  return Math.max(0, Math.ceil((endsAt - now) / 1000))
}

export interface WorkoutSetInput {
  setNumber: number
  reps?: number
  weight?: string | number | null
}

export interface CompletedExerciseInput {
  exerciseId: number
  sets: WorkoutSetInput[]
}

export interface SaveWorkoutInput {
  routineId?: number | null
  startedAt?: string
  duration: number
  notes?: string
  completedExercises: CompletedExerciseInput[]
}

export interface NormalizedSetRow {
  exerciseId: number
  setNumber: number
  reps: number
  weight?: string
}

export interface ExerciseProgressSummary {
  exerciseId: number
  latestWeight?: string
  latestReps: number
  maxWeight?: string
}

export interface PreparedWorkoutSave {
  routineId?: number
  startedAt: Date
  duration: number
  notes?: string
  sets: NormalizedSetRow[]
  progressByExercise: ExerciseProgressSummary[]
}

export function normalizeWorkoutWeight(value?: string | number | null): string | undefined {
  if (value === undefined || value === null) return undefined
  const raw = String(value).trim()
  if (!raw) return undefined

  const normalized = raw.replace(',', '.')
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(normalized)) {
    throw new Error(`Beban "${raw}" tidak valid. Gunakan angka positif maksimal 2 angka desimal.`)
  }

  const parsed = Number(normalized)
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > MAX_WEIGHT_KG) {
    throw new Error(`Beban "${raw}" melebihi batas yang diperbolehkan.`)
  }

  return parsed.toFixed(2)
}

export function prepareWorkoutSavePayload(data: SaveWorkoutInput, now = Date.now()): PreparedWorkoutSave {
  if (!data || typeof data !== 'object') {
    throw new Error('Data latihan tidak valid.')
  }

  const duration = Number(data.duration)
  if (!Number.isFinite(duration) || duration < 1 || duration > MAX_WORKOUT_DURATION_MINUTES) {
    throw new Error('Durasi latihan tidak valid.')
  }
  const normalizedDuration = Math.max(1, Math.round(duration))

  const startedAt = data.startedAt
    ? new Date(data.startedAt)
    : new Date(now - normalizedDuration * 60_000)

  const minValidTime = Date.UTC(2000, 0, 1)
  if (
    !Number.isFinite(startedAt.getTime()) ||
    startedAt.getTime() < minValidTime ||
    startedAt.getTime() > now + WORKOUT_CLOCK_SKEW_MS
  ) {
    throw new Error('Waktu latihan tidak valid.')
  }

  let routineId: number | undefined
  if (data.routineId !== undefined && data.routineId !== null) {
    const parsedRoutineId = Number(data.routineId)
    if (!Number.isSafeInteger(parsedRoutineId) || parsedRoutineId <= 0) {
      throw new Error('Rutinitas tidak valid.')
    }
    routineId = parsedRoutineId
  }

  if (!Array.isArray(data.completedExercises) || data.completedExercises.length === 0) {
    throw new Error('Minimal satu set selesai diperlukan untuk menyimpan latihan.')
  }

  const sets: NormalizedSetRow[] = []
  const progressMap = new Map<number, ExerciseProgressSummary>()

  for (const ex of data.completedExercises) {
    const exerciseId = Number(ex?.exerciseId)
    if (!Number.isSafeInteger(exerciseId) || exerciseId <= 0) {
      throw new Error('Gerakan latihan tidak valid.')
    }
    if (!Array.isArray(ex.sets)) continue

    for (const s of ex.sets) {
      const setNumber = Number(s?.setNumber)
      const reps = Number(s?.reps)
      if (!Number.isSafeInteger(setNumber) || setNumber <= 0) {
        throw new Error('Nomor set tidak valid.')
      }
      if (!Number.isSafeInteger(reps) || reps <= 0 || reps > 10_000) {
        throw new Error('Jumlah repetisi tidak valid.')
      }

      const weight = normalizeWorkoutWeight(s?.weight)
      sets.push({
        exerciseId,
        setNumber,
        reps,
        weight,
      })

      const prev = progressMap.get(exerciseId)
      const numericWeight = weight !== undefined ? Number(weight) : undefined
      const prevMax = prev?.maxWeight !== undefined ? Number(prev.maxWeight) : undefined
      const nextMax =
        numericWeight !== undefined
          ? prevMax !== undefined
            ? Math.max(prevMax, numericWeight).toFixed(2)
            : weight
          : prev?.maxWeight

      progressMap.set(exerciseId, {
        exerciseId,
        latestWeight: weight !== undefined ? weight : prev?.latestWeight,
        latestReps: reps,
        maxWeight: nextMax,
      })
    }
  }

  if (sets.length === 0) {
    throw new Error('Minimal satu set selesai diperlukan untuk menyimpan latihan.')
  }

  const trimmedNotes = typeof data.notes === 'string' ? data.notes.trim() : ''

  return {
    routineId,
    startedAt,
    duration: normalizedDuration,
    notes: trimmedNotes || undefined,
    sets,
    progressByExercise: Array.from(progressMap.values()),
  }
}

export function mergeExerciseProgress(
  existing: { weight: string | null; reps: number | null; maxWeight: string | null },
  incoming: ExerciseProgressSummary,
) {
  const existingMax = existing.maxWeight !== null ? Number(existing.maxWeight) : NaN
  const incomingMax = incoming.maxWeight !== undefined ? Number(incoming.maxWeight) : NaN

  let maxWeight: string | null = existing.maxWeight
  if (Number.isFinite(incomingMax)) {
    maxWeight = Number.isFinite(existingMax)
      ? Math.max(existingMax, incomingMax).toFixed(2)
      : incomingMax.toFixed(2)
  }

  return {
    weight: incoming.latestWeight !== undefined ? incoming.latestWeight : existing.weight,
    reps: incoming.latestReps > 0 ? incoming.latestReps : existing.reps,
    maxWeight,
  }
}

export interface SanitizedSavedSet {
  setNumber: number
  reps?: number
  weight?: string
  completed: boolean
  previousReps?: number
  previousWeight?: string
}

export interface SanitizedSavedExercise {
  id: number
  name: string
  targetSets: number
  sets: SanitizedSavedSet[]
}

export interface SanitizedSavedWorkoutSession {
  routineId?: number
  exercises: SanitizedSavedExercise[]
  notes: string
  actualStartTime: Date
  elapsedSeconds: number
  defaultRestDuration: number
  autoRestEnabled: boolean
  rest: {
    active: boolean
    paused: boolean
    endsAt: number | null
    remaining: number
    expiredWhileAway: boolean
  }
}

export function sanitizeSavedWorkoutSession(raw: unknown, now = Date.now()): SanitizedSavedWorkoutSession | null {
  if (!raw || typeof raw !== 'object') return null
  const data = raw as Record<string, unknown>
  if (!data.workoutStarted) return null

  const rawRoutineId = Number(data.routineId)
  const routineId = Number.isSafeInteger(rawRoutineId) && rawRoutineId > 0 ? rawRoutineId : undefined

  const rawElapsed = Number(data.elapsedSeconds)
  const safeElapsed = Number.isFinite(rawElapsed) && rawElapsed >= 0 ? Math.floor(rawElapsed) : 0

  let actualStartTime: Date
  const parsedStart = typeof data.actualStartTime === 'string' || typeof data.actualStartTime === 'number'
    ? new Date(data.actualStartTime)
    : null

  if (parsedStart && Number.isFinite(parsedStart.getTime()) && parsedStart.getTime() <= now + WORKOUT_CLOCK_SKEW_MS) {
    actualStartTime = parsedStart
  } else {
    actualStartTime = new Date(now - safeElapsed * 1000)
  }

  const exercises: SanitizedSavedExercise[] = []
  if (Array.isArray(data.exercises)) {
    for (const item of data.exercises) {
      if (!item || typeof item !== 'object') continue
      const ex = item as Record<string, unknown>
      const id = Number(ex.id)
      if (!Number.isSafeInteger(id) || id <= 0) continue

      const sets: SanitizedSavedSet[] = []
      if (Array.isArray(ex.sets)) {
        ex.sets.forEach((rawSet, idx) => {
          if (!rawSet || typeof rawSet !== 'object') return
          const s = rawSet as Record<string, unknown>
          const parsedReps = s.reps === '' || s.reps === null || s.reps === undefined ? undefined : Number(s.reps)
          const reps = parsedReps !== undefined && Number.isFinite(parsedReps) && parsedReps > 0 ? Math.trunc(parsedReps) : undefined
          const parsedPrevReps = s.previousReps === null || s.previousReps === undefined ? undefined : Number(s.previousReps)
          const previousReps = parsedPrevReps !== undefined && Number.isFinite(parsedPrevReps) && parsedPrevReps > 0 ? Math.trunc(parsedPrevReps) : undefined

          sets.push({
            setNumber: Number.isSafeInteger(Number(s.setNumber)) && Number(s.setNumber) > 0 ? Number(s.setNumber) : idx + 1,
            reps,
            weight: typeof s.weight === 'string' ? s.weight : typeof s.weight === 'number' && Number.isFinite(s.weight) ? String(s.weight) : undefined,
            completed: Boolean(s.completed),
            previousReps,
            previousWeight: typeof s.previousWeight === 'string' ? s.previousWeight : undefined,
          })
        })
      }

      const targetSets = Number.isSafeInteger(Number(ex.targetSets)) && Number(ex.targetSets) > 0
        ? Number(ex.targetSets)
        : Math.max(1, sets.length)

      exercises.push({
        id,
        name: typeof ex.name === 'string' && ex.name.trim() ? ex.name : `Exercise #${id}`,
        targetSets,
        sets,
      })
    }
  }

  const rawDefaultRest = Number(data.defaultRestDuration)
  const defaultRestDuration = Number.isFinite(rawDefaultRest) && rawDefaultRest > 0 ? Math.round(rawDefaultRest) : 90
  const autoRestEnabled = typeof data.autoRestEnabled === 'boolean' ? data.autoRestEnabled : true

  let rest = {
    active: false,
    paused: false,
    endsAt: null as number | null,
    remaining: 0,
    expiredWhileAway: false,
  }

  if (data.rest && typeof data.rest === 'object') {
    const r = data.rest as Record<string, unknown>
    const paused = Boolean(r.paused)
    const active = Boolean(r.active)
    const endsAt = typeof r.endsAt === 'number' && Number.isFinite(r.endsAt) ? r.endsAt : null
    const rawRemaining = Number(r.remaining)
    const remaining = paused
      ? (Number.isFinite(rawRemaining) && rawRemaining > 0 ? Math.ceil(rawRemaining) : 0)
      : (endsAt !== null ? calcRemainingRestSeconds(endsAt, now) : 0)

    rest = {
      active: active && remaining > 0,
      paused: paused && remaining > 0,
      endsAt: paused || remaining <= 0 ? null : endsAt,
      remaining,
      expiredWhileAway: active && !paused && remaining === 0,
    }
  }

  return {
    routineId,
    exercises,
    notes: typeof data.notes === 'string' ? data.notes : '',
    actualStartTime,
    elapsedSeconds: calcElapsedSeconds(actualStartTime, now),
    defaultRestDuration,
    autoRestEnabled,
    rest,
  }
}

const MS_PER_WEEK = 7 * 24 * 60 * 60 * 1000

/**
 * Returns a DST-proof integer week index anchored to Monday 00:00 UTC of the date's local calendar day.
 */
function mondayWeekIndex(date: Date): number {
  const utcDay = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
  const dayOfWeek = new Date(utcDay).getUTCDay()
  const offsetToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek
  const mondayUtc = utcDay + offsetToMonday * 24 * 60 * 60 * 1000
  return Math.round(mondayUtc / MS_PER_WEEK)
}

export function computeWorkoutStreak(workoutDates: Date[], now = new Date()) {
  const validDates = workoutDates.filter((d) => Number.isFinite(d.getTime()))
  const uniqueWeeks = Array.from(new Set(validDates.map(mondayWeekIndex))).sort((a, b) => b - a)
  const currentWeek = mondayWeekIndex(now)

  let currentStreak = 0
  let activeStreak = false

  if (uniqueWeeks.length > 0) {
    const newestWeek = uniqueWeeks[0]
    if (newestWeek === currentWeek || newestWeek === currentWeek - 1) {
      activeStreak = true
      currentStreak = 1
      let expectedWeek = newestWeek - 1
      for (let i = 1; i < uniqueWeeks.length; i++) {
        if (uniqueWeeks[i] === expectedWeek) {
          currentStreak++
          expectedWeek--
        } else if (uniqueWeeks[i] < expectedWeek) {
          break
        }
      }
    }
  }

  let bestStreak = 0
  if (uniqueWeeks.length > 0) {
    const sortedAsc = [...uniqueWeeks].sort((a, b) => a - b)
    let tempStreak = 1
    bestStreak = 1
    for (let i = 1; i < sortedAsc.length; i++) {
      if (sortedAsc[i] === sortedAsc[i - 1] + 1) {
        tempStreak++
        if (tempStreak > bestStreak) {
          bestStreak = tempStreak
        }
      } else {
        tempStreak = 1
      }
    }
  }

  return {
    currentStreak,
    bestStreak,
    activeStreak,
    workedOutThisWeek: uniqueWeeks.includes(currentWeek),
  }
}
