'use server'

import { getSession } from '@/lib/simple-auth'
import { db } from '@/lib/db'
import { routine, routineExercise, routineShare, exercise, user } from '@/lib/db/schema'
import { normalizeWorkoutWeight } from '@/lib/workout-save'
import { eq, and, or } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'

async function getUserId() {
  const session = await getSession()
  if (!session?.user) throw new Error('Unauthorized')
  return session.user.id
}

// Get user's routines
export async function getUserRoutines() {
  const userId = await getUserId()
  return db.select().from(routine).where(eq(routine.userId, userId))
}

// Get system template routines
export async function getTemplateRoutines() {
  return db.select().from(routine).where(eq(routine.userId, 'system'))
}

// Get single routine with exercises
export async function getRoutine(id: number) {
  const userId = await getUserId()
  const routineData = await db
    .select()
    .from(routine)
    .where(
      and(
        eq(routine.id, id),
        or(
          eq(routine.userId, userId),
          eq(routine.userId, 'system'),
          eq(routine.isPublic, true),
        ),
      ),
    )

  if (!routineData.length) throw new Error('Routine not found')
  return routineData[0]
}

// Create routine
export async function createRoutine(data: { name: string; description?: string }) {
  const userId = await getUserId()
  const cleanName = data.name.trim()
  if (!cleanName) throw new Error('Nama rutinitas tidak boleh kosong')

  const result = await db
    .insert(routine)
    .values({
      name: cleanName,
      description: data.description?.trim() || undefined,
      userId,
    })
    .returning()

  revalidatePath('/routines')
  return result[0]
}

// Create a routine and all its exercises atomically in a single transaction
export async function createRoutineWithExercises(data: {
  name: string
  description?: string
  exercises: {
    exerciseId: number
    sets: number
    reps?: number
    weight?: string
  }[]
}) {
  const userId = await getUserId()
  const cleanName = data.name.trim()
  if (!cleanName) throw new Error('Nama rutinitas tidak boleh kosong')
  if (!Array.isArray(data.exercises) || data.exercises.length === 0) {
    throw new Error('Tambahkan minimal satu gerakan ke rutinitas')
  }

  const normalizedExercises = data.exercises.map((ex, index) => {
    const exerciseId = Number(ex.exerciseId)
    const sets = Number(ex.sets)
    const reps = ex.reps === undefined || ex.reps === null ? undefined : Number(ex.reps)

    if (!Number.isSafeInteger(exerciseId) || exerciseId <= 0) {
      throw new Error('Gerakan rutinitas tidak valid')
    }
    if (!Number.isSafeInteger(sets) || sets < 1 || sets > 50) {
      throw new Error('Jumlah set harus antara 1 sampai 50')
    }
    if (reps !== undefined && (!Number.isSafeInteger(reps) || reps < 1 || reps > 10_000)) {
      throw new Error('Jumlah repetisi tidak valid')
    }

    return {
      exerciseId,
      sets,
      reps,
      weight: normalizeWorkoutWeight(ex.weight),
      orderIndex: index,
    }
  })

  const created = await db.transaction(async (tx) => {
    const [newRoutine] = await tx
      .insert(routine)
      .values({
        name: cleanName,
        description: data.description?.trim() || undefined,
        userId,
      })
      .returning()

    await tx.insert(routineExercise).values(
      normalizedExercises.map((ex) => ({
        routineId: newRoutine.id,
        exerciseId: ex.exerciseId,
        sets: ex.sets,
        reps: ex.reps,
        weight: ex.weight,
        orderIndex: ex.orderIndex,
      })),
    )

    return newRoutine
  })

  revalidatePath('/routines')
  revalidatePath('/')
  return created
}

// Update routine
export async function updateRoutine(
  id: number,
  data: { name?: string; description?: string; isActive?: boolean },
) {
  const userId = await getUserId()
  const updateData = {
    ...data,
    ...(data.name !== undefined ? { name: data.name.trim() } : {}),
  }
  if (updateData.name !== undefined && !updateData.name) {
    throw new Error('Nama rutinitas tidak boleh kosong')
  }

  const result = await db
    .update(routine)
    .set(updateData)
    .where(and(eq(routine.id, id), eq(routine.userId, userId)))
    .returning()

  revalidatePath('/routines')
  return result[0]
}

// Delete routine and its child rows atomically
export async function deleteRoutine(id: number) {
  const userId = await getUserId()

  await db.transaction(async (tx) => {
    const deleted = await tx
      .delete(routine)
      .where(and(eq(routine.id, id), eq(routine.userId, userId)))
      .returning({ id: routine.id })

    if (deleted.length > 0) {
      await tx.delete(routineExercise).where(eq(routineExercise.routineId, id))
      await tx.delete(routineShare).where(eq(routineShare.routineId, id))
    }
  })

  revalidatePath('/routines')
  revalidatePath('/')
}

// Add exercise to routine
export async function addExerciseToRoutine(data: {
  routineId: number
  exerciseId: number
  sets: number
  reps?: number
  weight?: string
  duration?: number
  rest?: number
  orderIndex: number
}) {
  const userId = await getUserId()

  // Verify user owns the routine
  const routineData = await db
    .select({ id: routine.id })
    .from(routine)
    .where(and(eq(routine.id, data.routineId), eq(routine.userId, userId)))

  if (!routineData.length) throw new Error('Routine not found')

  const sets = Number(data.sets)
  if (!Number.isSafeInteger(sets) || sets < 1 || sets > 50) {
    throw new Error('Jumlah set tidak valid')
  }

  const result = await db
    .insert(routineExercise)
    .values({
      ...data,
      sets,
      weight: normalizeWorkoutWeight(data.weight),
    })
    .returning()

  revalidatePath('/routines')
  return result[0]
}

// Remove exercise from routine
export async function removeExerciseFromRoutine(routineId: number, routineExerciseId: number) {
  const userId = await getUserId()

  // Verify user owns the routine
  const routineData = await db
    .select({ id: routine.id })
    .from(routine)
    .where(and(eq(routine.id, routineId), eq(routine.userId, userId)))

  if (!routineData.length) throw new Error('Routine not found')

  await db
    .delete(routineExercise)
    .where(
      and(
        eq(routineExercise.id, routineExerciseId),
        eq(routineExercise.routineId, routineId),
      ),
    )

  revalidatePath('/routines')
}

// Fetch exercises belonging to a routine (with default sets/reps/weights)
export async function getRoutineExercises(routineId: number) {
  const userId = await getUserId()

  // Verify ownership, template or public status
  const routineData = await db
    .select({ id: routine.id })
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

  if (!routineData.length) throw new Error('Routine not found')

  return db
    .select({
      id: exercise.id,
      name: exercise.name,
      sets: routineExercise.sets,
      reps: routineExercise.reps,
      weight: routineExercise.weight,
    })
    .from(routineExercise)
    .innerJoin(exercise, eq(routineExercise.exerciseId, exercise.id))
    .where(eq(routineExercise.routineId, routineId))
    .orderBy(routineExercise.orderIndex)
}

// Share a routine directly to another user by username
export async function shareRoutineToUser(routineId: number, receiverUsername: string) {
  const senderId = await getUserId()
  const cleanUsername = receiverUsername.trim().replace(/^@+/, '').toLowerCase()

  if (!cleanUsername) {
    throw new Error('Username tidak boleh kosong')
  }

  // Verify sender owns or can access this routine
  const routineAccess = await db
    .select({ id: routine.id })
    .from(routine)
    .where(
      and(
        eq(routine.id, routineId),
        or(
          eq(routine.userId, senderId),
          eq(routine.userId, 'system'),
          eq(routine.isPublic, true),
        ),
      ),
    )

  if (!routineAccess.length) {
    throw new Error('Rutinitas tidak ditemukan atau tidak dapat dibagikan')
  }

  // 1. Find receiver by username
  const receiverResult = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.username, cleanUsername))

  if (!receiverResult.length) {
    throw new Error(`Username "@${cleanUsername}" tidak ditemukan`)
  }

  const receiverId = receiverResult[0].id

  if (senderId === receiverId) {
    throw new Error('Anda tidak dapat membagikan rutinitas kepada diri sendiri')
  }

  // 2. Check if already shared and pending
  const existingShare = await db
    .select({ id: routineShare.id })
    .from(routineShare)
    .where(
      and(
        eq(routineShare.routineId, routineId),
        eq(routineShare.senderId, senderId),
        eq(routineShare.receiverId, receiverId),
        eq(routineShare.status, 'pending'),
      ),
    )

  if (existingShare.length > 0) {
    throw new Error('Rutinitas sudah dibagikan ke pengguna ini dan sedang menunggu persetujuan')
  }

  // 3. Insert routine share record
  await db.insert(routineShare).values({
    routineId,
    senderId,
    receiverId,
    status: 'pending',
  })

  return { success: true }
}

// Get pending shared routines for logged-in user
export async function getPendingSharedRoutines() {
  const userId = await getUserId()

  const pendingShares = await db
    .select({
      id: routineShare.id,
      routineId: routineShare.routineId,
      status: routineShare.status,
      createdAt: routineShare.createdAt,
      routineName: routine.name,
      routineDescription: routine.description,
      senderName: user.name,
      senderUsername: user.username,
    })
    .from(routineShare)
    .innerJoin(routine, eq(routineShare.routineId, routine.id))
    .innerJoin(user, eq(routineShare.senderId, user.id))
    .where(
      and(
        eq(routineShare.receiverId, userId),
        eq(routineShare.status, 'pending'),
      ),
    )

  return pendingShares
}

// Accept or decline a shared routine atomically (prevents double-accept duplicates)
export async function respondToSharedRoutine(shareId: number, action: 'accept' | 'decline') {
  const userId = await getUserId()

  await db.transaction(async (tx) => {
    // 1. Atomically claim the pending share record
    const claimed = await tx
      .update(routineShare)
      .set({ status: action === 'accept' ? 'accepted' : 'declined' })
      .where(
        and(
          eq(routineShare.id, shareId),
          eq(routineShare.receiverId, userId),
          eq(routineShare.status, 'pending'),
        ),
      )
      .returning()

    if (!claimed.length) {
      throw new Error('Data berbagi rutinitas tidak ditemukan atau sudah diproses')
    }

    const shareRecord = claimed[0]

    if (action === 'accept') {
      // 2. Fetch source routine
      const sourceRoutineData = await tx
        .select()
        .from(routine)
        .where(eq(routine.id, shareRecord.routineId))

      if (!sourceRoutineData.length) {
        throw new Error('Rutinitas asal tidak ditemukan')
      }

      const sourceRoutine = sourceRoutineData[0]

      // 3. Fetch source exercises
      const sourceExercises = await tx
        .select()
        .from(routineExercise)
        .where(eq(routineExercise.routineId, shareRecord.routineId))
        .orderBy(routineExercise.orderIndex)

      // 4. Create new routine for receiver
      const [newRoutine] = await tx
        .insert(routine)
        .values({
          userId,
          name: sourceRoutine.name,
          description: sourceRoutine.description,
          isPublic: false,
          isActive: true,
        })
        .returning()

      // 5. Batch-copy exercises to new routine
      if (sourceExercises.length > 0) {
        await tx.insert(routineExercise).values(
          sourceExercises.map((se) => ({
            routineId: newRoutine.id,
            exerciseId: se.exerciseId,
            sets: se.sets,
            reps: se.reps,
            weight: se.weight,
            duration: se.duration,
            rest: se.rest,
            orderIndex: se.orderIndex,
          })),
        )
      }
    }
  })

  revalidatePath('/routines')
  revalidatePath('/')
  return { success: true }
}
