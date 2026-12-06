'use server'

import { getSession } from '@/lib/simple-auth'
import { db, pool } from '@/lib/db'
import { groupPreviousSets, previousWorkoutSetsQuery } from '@/lib/workout-history'
import {
  mergeExerciseProgress,
  normalizeWorkoutWeight,
  prepareWorkoutSavePayload,
  type SaveWorkoutInput,
} from '@/lib/workout-save'
import { workout, workoutSet, progress, exercise, routine } from '@/lib/db/schema'
import { eq, and, or, desc, gte, lte, isNotNull, inArray, sql } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'

async function getUserId() {
  const session = await getSession()
  if (!session?.user) throw new Error('Unauthorized')
  return session.user.id
}

// Get user's workouts
export async function getUserWorkouts(limit?: number) {
  const userId = await getUserId()

  const baseQuery = db
    .select({
      id: workout.id,
      userId: workout.userId,
      routineId: workout.routineId,
      name: workout.name,
      startedAt: workout.startedAt,
      completedAt: workout.completedAt,
      duration: workout.duration,
      notes: workout.notes,
      createdAt: workout.createdAt,
      routineName: routine.name,
    })
    .from(workout)
    .leftJoin(routine, eq(workout.routineId, routine.id))
    .where(eq(workout.userId, userId))
    .orderBy(desc(workout.createdAt))

  if (limit) {
    return baseQuery.limit(limit)
  }

  return baseQuery
}

// Get workout details
export async function getWorkout(id: number) {
  const session = await getSession()
  if (!session?.user) throw new Error('Unauthorized')
  const userId = session.user.id

  const workoutData = await db
    .select({
      id: workout.id,
      userId: workout.userId,
      routineId: workout.routineId,
      name: workout.name,
      startedAt: workout.startedAt,
      completedAt: workout.completedAt,
      duration: workout.duration,
      notes: workout.notes,
      createdAt: workout.createdAt,
      routineName: routine.name,
    })
    .from(workout)
    .leftJoin(routine, eq(workout.routineId, routine.id))
    .where(and(eq(workout.id, id), eq(workout.userId, userId)))

  if (!workoutData.length) throw new Error('Workout not found')

  const sets = await db
    .select({
      id: workoutSet.id,
      workoutId: workoutSet.workoutId,
      exerciseId: workoutSet.exerciseId,
      setNumber: workoutSet.setNumber,
      reps: workoutSet.reps,
      weight: workoutSet.weight,
      duration: workoutSet.duration,
      notes: workoutSet.notes,
      exerciseName: exercise.name,
      exerciseCategory: exercise.category,
    })
    .from(workoutSet)
    .innerJoin(exercise, eq(workoutSet.exerciseId, exercise.id))
    .where(eq(workoutSet.workoutId, id))
    .orderBy(workoutSet.setNumber)

  return {
    ...workoutData[0],
    sets,
    userName: session.user.name,
    userEmail: session.user.email,
  }
}

// Start workout
export async function startWorkout(routineId?: number) {
  const userId = await getUserId()
  let name = 'Quick Workout'
  let validRoutineId: number | undefined

  if (routineId) {
    const routineData = await db
      .select({ id: routine.id, name: routine.name })
      .from(routine)
      .where(
        and(
          eq(routine.id, routineId),
          or(
            eq(routine.userId, userId),
            eq(routine.userId, 'system'),
            eq(routine.isPublic, true),
          ),
        ),
      )
    if (routineData.length > 0) {
      name = routineData[0].name
      validRoutineId = routineData[0].id
    }
  }

  const result = await db
    .insert(workout)
    .values({
      userId,
      routineId: validRoutineId,
      name,
      startedAt: new Date(),
    })
    .returning()

  revalidatePath('/workouts')
  return result[0]
}

// End workout
export async function endWorkout(id: number, duration: number, notes?: string) {
  const userId = await getUserId()
  const result = await db
    .update(workout)
    .set({
      completedAt: new Date(),
      duration,
      notes,
    })
    .where(and(eq(workout.id, id), eq(workout.userId, userId)))
    .returning()

  revalidatePath('/workouts')
  return result[0]
}

// Log workout set
export async function logWorkoutSet(data: {
  workoutId: number
  exerciseId: number
  setNumber: number
  reps?: number
  weight?: string
  duration?: number
  notes?: string
}) {
  const userId = await getUserId()
  const normalizedWeight = normalizeWorkoutWeight(data.weight)

  // Verify user owns the workout
  const workoutData = await db
    .select({ id: workout.id })
    .from(workout)
    .where(and(eq(workout.id, data.workoutId), eq(workout.userId, userId)))

  if (!workoutData.length) throw new Error('Workout not found')

  const result = await db
    .insert(workoutSet)
    .values({
      ...data,
      weight: normalizedWeight,
    })
    .returning()

  // Update progress for this exercise
  if (normalizedWeight !== undefined || (data.reps && data.reps > 0)) {
    const existingProgress = await db
      .select()
      .from(progress)
      .where(
        and(
          eq(progress.userId, userId),
          eq(progress.exerciseId, data.exerciseId),
        ),
      )
      .orderBy(desc(progress.recordedAt), desc(progress.id))

    const reps = data.reps || 0

    if (existingProgress.length) {
      const merged = mergeExerciseProgress(existingProgress[0], {
        exerciseId: data.exerciseId,
        latestWeight: normalizedWeight,
        latestReps: reps,
        maxWeight: normalizedWeight,
      })

      await db
        .update(progress)
        .set({
          weight: merged.weight,
          reps: merged.reps,
          maxWeight: merged.maxWeight,
          recordedAt: new Date(),
        })
        .where(eq(progress.id, existingProgress[0].id))
    } else {
      await db.insert(progress).values({
        userId,
        exerciseId: data.exerciseId,
        weight: normalizedWeight,
        reps,
        maxWeight: normalizedWeight,
        recordedAt: new Date(),
      })
    }
  }

  revalidatePath('/workouts')
  revalidatePath('/progress')
  return result[0]
}

// Delete workout and its sets atomically
export async function deleteWorkout(id: number) {
  const userId = await getUserId()

  await db.transaction(async (tx) => {
    const deleted = await tx
      .delete(workout)
      .where(and(eq(workout.id, id), eq(workout.userId, userId)))
      .returning({ id: workout.id })

    if (deleted.length > 0) {
      await tx.delete(workoutSet).where(eq(workoutSet.workoutId, id))
    }
  })

  revalidatePath('/workouts')
  revalidatePath('/progress')
  revalidatePath('/')
}

// Verify if a completed workout for a given session start time already exists (post-error recovery)
export async function findCompletedWorkoutByStart(startedAtIso: string) {
  const userId = await getUserId()
  const startedAt = new Date(startedAtIso)
  if (!Number.isFinite(startedAt.getTime())) {
    return { found: false as const }
  }

  const windowStart = new Date(startedAt.getTime() - 1000)
  const windowEnd = new Date(startedAt.getTime() + 1000)

  const existing = await db
    .select({ id: workout.id })
    .from(workout)
    .where(
      and(
        eq(workout.userId, userId),
        gte(workout.startedAt, windowStart),
        lte(workout.startedAt, windowEnd),
        isNotNull(workout.completedAt),
      ),
    )
    .orderBy(desc(workout.id))
    .limit(1)

  if (existing.length > 0) {
    revalidatePath('/workouts')
    revalidatePath('/progress')
    revalidatePath('/')
    return { found: true as const, id: existing[0].id }
  }

  return { found: false as const }
}

// Save completed workout with all sets atomically, batched, and idempotently
export async function saveWorkout(data: SaveWorkoutInput) {
  const userId = await getUserId()
  const prepared = prepareWorkoutSavePayload(data)

  const savedWorkout = await db.transaction(async (tx) => {
    // Serialize concurrent saves for the same user so double-taps/retries cannot duplicate workouts.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${userId}))`)

    // Idempotency check: if this session's start timestamp was already saved, return it cleanly.
    const windowStart = new Date(prepared.startedAt.getTime() - 1000)
    const windowEnd = new Date(prepared.startedAt.getTime() + 1000)
    const existingWorkout = await tx
      .select()
      .from(workout)
      .where(
        and(
          eq(workout.userId, userId),
          gte(workout.startedAt, windowStart),
          lte(workout.startedAt, windowEnd),
          isNotNull(workout.completedAt),
        ),
      )
      .orderBy(desc(workout.id))
      .limit(1)

    if (existingWorkout.length > 0) {
      return existingWorkout[0]
    }

    let name = 'Quick Workout'
    let validRoutineId: number | undefined

    if (prepared.routineId) {
      const routineData = await tx
        .select({ id: routine.id, name: routine.name })
        .from(routine)
        .where(
          and(
            eq(routine.id, prepared.routineId),
            or(
              eq(routine.userId, userId),
              eq(routine.userId, 'system'),
              eq(routine.isPublic, true),
            ),
          ),
        )
        .limit(1)
      if (routineData.length > 0) {
        name = routineData[0].name
        validRoutineId = routineData[0].id
      }
    }

    const completedAt = new Date()

    // 1. Insert workout
    const [createdWorkout] = await tx
      .insert(workout)
      .values({
        userId,
        routineId: validRoutineId,
        name,
        startedAt: prepared.startedAt,
        completedAt,
        duration: prepared.duration,
        notes: prepared.notes,
      })
      .returning()

    // 2. Batch-insert all sets in one query
    await tx.insert(workoutSet).values(
      prepared.sets.map((s) => ({
        workoutId: createdWorkout.id,
        exerciseId: s.exerciseId,
        setNumber: s.setNumber,
        reps: s.reps,
        weight: s.weight,
      })),
    )

    // 3. Batch-fetch & upsert progress per unique exercise
    const exerciseIds = prepared.progressByExercise.map((p) => p.exerciseId)
    const existingProgressRows = await tx
      .select()
      .from(progress)
      .where(and(eq(progress.userId, userId), inArray(progress.exerciseId, exerciseIds)))
      .orderBy(desc(progress.recordedAt), desc(progress.id))

    const existingByExercise = new Map<number, typeof existingProgressRows[number]>()
    for (const row of existingProgressRows) {
      const current = existingByExercise.get(row.exerciseId)
      if (!current) {
        existingByExercise.set(row.exerciseId, row)
      } else {
        // Preserve highest maxWeight if legacy duplicate rows exist for the same exercise.
        const curMax = current.maxWeight !== null ? Number(current.maxWeight) : NaN
        const rowMax = row.maxWeight !== null ? Number(row.maxWeight) : NaN
        if (Number.isFinite(rowMax) && (!Number.isFinite(curMax) || rowMax > curMax)) {
          existingByExercise.set(row.exerciseId, { ...current, maxWeight: row.maxWeight })
        }
      }
    }

    const newProgressRows: {
      userId: string
      exerciseId: number
      weight?: string
      reps: number
      maxWeight?: string
      recordedAt: Date
    }[] = []

    const progressUpdates: {
      id: number
      weight: string | null
      reps: number | null
      maxWeight: string | null
    }[] = []

    for (const summary of prepared.progressByExercise) {
      const existing = existingByExercise.get(summary.exerciseId)
      if (existing) {
        const merged = mergeExerciseProgress(existing, summary)
        progressUpdates.push({
          id: existing.id,
          weight: merged.weight,
          reps: merged.reps,
          maxWeight: merged.maxWeight,
        })
      } else {
        newProgressRows.push({
          userId,
          exerciseId: summary.exerciseId,
          weight: summary.latestWeight,
          reps: summary.latestReps,
          maxWeight: summary.maxWeight,
          recordedAt: completedAt,
        })
      }
    }

    if (newProgressRows.length > 0) {
      await tx.insert(progress).values(newProgressRows)
    }

    if (progressUpdates.length > 0) {
      const weightCases = sql.join(
        progressUpdates.map((u) => sql`WHEN ${u.id} THEN ${u.weight}::numeric`),
        sql` `,
      )
      const repsCases = sql.join(
        progressUpdates.map((u) => sql`WHEN ${u.id} THEN ${u.reps}::integer`),
        sql` `,
      )
      const maxWeightCases = sql.join(
        progressUpdates.map((u) => sql`WHEN ${u.id} THEN ${u.maxWeight}::numeric`),
        sql` `,
      )

      await tx
        .update(progress)
        .set({
          weight: sql`CASE ${progress.id} ${weightCases} END`,
          reps: sql`CASE ${progress.id} ${repsCases} END`,
          maxWeight: sql`CASE ${progress.id} ${maxWeightCases} END`,
          recordedAt: completedAt,
        })
        .where(
          and(
            eq(progress.userId, userId),
            inArray(
              progress.id,
              progressUpdates.map((u) => u.id),
            ),
          ),
        )
    }

    return createdWorkout
  })

  revalidatePath('/workouts')
  revalidatePath('/progress')
  revalidatePath('/')
  return savedWorkout
}

// Update workout name
export async function updateWorkoutName(id: number, name: string) {
  const userId = await getUserId()
  const cleanName = name.trim()
  if (!cleanName) throw new Error('Nama workout tidak boleh kosong')
  const result = await db
    .update(workout)
    .set({ name: cleanName })
    .where(and(eq(workout.id, id), eq(workout.userId, userId)))
    .returning()

  revalidatePath('/workouts')
  revalidatePath('/')
  return result[0]
}

// Get previous logged sets for a specific exercise
export async function getPreviousWorkoutSets(exerciseId: number) {
  return (await getPreviousWorkoutSetsBatch([exerciseId]))[exerciseId] ?? []
}

export async function getPreviousWorkoutSetsBatch(exerciseIds: number[]) {
  const userId = await getUserId()
  if (!exerciseIds.every(id => Number.isSafeInteger(id) && id > 0)) throw new Error('Exercise IDs tidak valid')
  if (!exerciseIds.length) return {}
  const result = await pool.query(previousWorkoutSetsQuery, [userId, exerciseIds])
  return groupPreviousSets(result.rows)
}
