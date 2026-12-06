export const previousWorkoutSetsQuery = `
  WITH latest AS (
    SELECT DISTINCT ON (ws.exerciseid) ws.exerciseid, w.id AS workoutid
    FROM workout w
    JOIN "workoutSet" ws ON ws.workoutid = w.id
    WHERE w.userid = $1 AND w.completedat > to_timestamp(0)
      AND ws.exerciseid = ANY($2::int[])
    ORDER BY ws.exerciseid, w.completedat DESC, w.id DESC
  )
  SELECT ws.exerciseid AS "exerciseId", ws.setnumber AS "setNumber", ws.reps, ws.weight
  FROM latest
  JOIN "workoutSet" ws ON ws.workoutid = latest.workoutid AND ws.exerciseid = latest.exerciseid
  ORDER BY ws.exerciseid, ws.setnumber
`

interface PreviousSetRow {
  exerciseId: number
  setNumber: number
  reps: number | null
  weight: string | null
}

export interface PreviousWorkoutSet {
  setNumber: number
  reps?: number
  weight?: string
}

export function groupPreviousSets(rows: PreviousSetRow[]) {
  const grouped: Record<number, PreviousWorkoutSet[]> = {}
  for (const row of rows) {
    const sets = grouped[row.exerciseId] ?? (grouped[row.exerciseId] = [])
    sets.push({ setNumber: row.setNumber, reps: row.reps || undefined, weight: row.weight || undefined })
  }
  return grouped
}

export function formatEditableWeight(weight?: string | number | null): string | undefined {
  if (weight === undefined || weight === null) return undefined
  const raw = String(weight).trim()
  if (!raw) return undefined
  const parsed = Number(raw.replace(',', '.'))
  if (!Number.isFinite(parsed) || parsed < 0) return raw
  return String(Number(parsed.toFixed(2)))
}

export interface PrefilledWorkoutSet {
  setNumber: number
  reps?: number
  weight?: string
  completed: boolean
  previousReps?: number
  previousWeight?: string
}

export function buildInitialSetsFromHistory(params: {
  targetSets?: number
  templateReps?: number | null
  templateWeight?: string | number | null
  previousSets?: PreviousWorkoutSet[]
  fallbackDefaultReps?: number
}): PrefilledWorkoutSet[] {
  const prevSets = params.previousSets ?? []
  const setCount = params.targetSets && params.targetSets > 0
    ? params.targetSets
    : (prevSets.length > 0 ? prevSets.length : 3)

  const lastPrevSet = prevSets.length > 0 ? prevSets[prevSets.length - 1] : undefined
  const templateWeight = formatEditableWeight(params.templateWeight)
  const templateReps = params.templateReps && params.templateReps > 0 ? params.templateReps : undefined

  const sets: PrefilledWorkoutSet[] = []
  for (let s = 1; s <= setCount; s++) {
    const exactPrev = prevSets.find((p) => p.setNumber === s) ?? prevSets[s - 1]
    const historySource = exactPrev ?? lastPrevSet

    const historyWeight = formatEditableWeight(historySource?.weight)
    const exactPrevWeight = formatEditableWeight(exactPrev?.weight)

    const reps = historySource?.reps ?? templateReps ?? params.fallbackDefaultReps
    // Only fall back to template weight when there is no previous history for this exercise.
    const weight = prevSets.length > 0 ? historyWeight : templateWeight

    sets.push({
      setNumber: s,
      reps,
      weight,
      completed: false,
      previousReps: exactPrev?.reps || undefined,
      previousWeight: exactPrevWeight,
    })
  }

  return sets
}

export function buildAddedSetFromHistory(params: {
  nextSetNumber: number
  lastCurrentSet?: { reps?: number; weight?: string }
  previousSets?: PreviousWorkoutSet[]
}): PrefilledWorkoutSet {
  const prevSets = params.previousSets ?? []
  const exactPrev = prevSets.find((p) => p.setNumber === params.nextSetNumber) ?? prevSets[params.nextSetNumber - 1]
  const lastPrev = prevSets.length > 0 ? prevSets[prevSets.length - 1] : undefined

  const exactPrevWeight = formatEditableWeight(exactPrev?.weight)
  const lastPrevWeight = formatEditableWeight(lastPrev?.weight)
  const currentWeight = formatEditableWeight(params.lastCurrentSet?.weight)

  const reps = exactPrev?.reps ?? params.lastCurrentSet?.reps ?? lastPrev?.reps ?? 10
  const weight = exactPrev
    ? exactPrevWeight
    : (currentWeight ?? lastPrevWeight)

  return {
    setNumber: params.nextSetNumber,
    reps,
    weight,
    completed: false,
    previousReps: exactPrev?.reps || undefined,
    previousWeight: exactPrevWeight,
  }
}
