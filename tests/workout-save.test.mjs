import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  computeWorkoutStreak,
  mergeExerciseProgress,
  normalizeWorkoutWeight,
  prepareWorkoutSavePayload,
  sanitizeSavedWorkoutSession,
} from '../lib/workout-save.ts'

test('normalizeWorkoutWeight handles comma decimals, whitespace, zero bodyweight, and rejects invalid text', () => {
  assert.equal(normalizeWorkoutWeight(undefined), undefined)
  assert.equal(normalizeWorkoutWeight(null), undefined)
  assert.equal(normalizeWorkoutWeight(''), undefined)
  assert.equal(normalizeWorkoutWeight('   '), undefined)
  assert.equal(normalizeWorkoutWeight('0'), '0.00')
  assert.equal(normalizeWorkoutWeight('0,0'), '0.00')
  assert.equal(normalizeWorkoutWeight(' 12,5 '), '12.50')
  assert.equal(normalizeWorkoutWeight('60.25'), '60.25')
  assert.equal(normalizeWorkoutWeight(100), '100.00')

  for (const invalid of ['-5', '60kg', 'abc', '12.345', '12,345', '.', '1e3', '100000000']) {
    assert.throws(() => normalizeWorkoutWeight(invalid), /tidak valid|melebihi batas/, `Expected rejection for ${invalid}`)
  }
})

test('prepareWorkoutSavePayload normalizes sets, tolerates small clock skew, and aggregates per-exercise progress', () => {
  const now = Date.parse('2026-12-06T12:00:00.000Z')
  // Device clock 30 seconds ahead of server should NOT fail
  const slightlyAheadStart = new Date(now + 30_000).toISOString()

  const prepared = prepareWorkoutSavePayload({
    routineId: 5,
    startedAt: slightlyAheadStart,
    duration: 45,
    notes: '  Great session!  ',
    completedExercises: [
      {
        exerciseId: 10,
        sets: [
          { setNumber: 1, reps: 10, weight: '60,5' },
          { setNumber: 2, reps: 8, weight: '70' },
          { setNumber: 3, reps: 10, weight: '65' },
        ],
      },
      {
        exerciseId: 20,
        sets: [
          { setNumber: 1, reps: 12, weight: '0' },
          { setNumber: 2, reps: 12, weight: '' },
        ],
      },
    ],
  }, now)

  assert.equal(prepared.routineId, 5)
  assert.equal(prepared.duration, 45)
  assert.equal(prepared.notes, 'Great session!')
  assert.equal(prepared.sets.length, 5)
  assert.equal(prepared.sets[0].weight, '60.50')
  assert.equal(prepared.sets[3].weight, '0.00')
  assert.equal(prepared.sets[4].weight, undefined)

  assert.deepEqual(prepared.progressByExercise, [
    { exerciseId: 10, latestWeight: '65.00', latestReps: 10, maxWeight: '70.00' },
    { exerciseId: 20, latestWeight: '0.00', latestReps: 12, maxWeight: '0.00' },
  ])

  // Far-future timestamp (> 5 minutes) must still be rejected
  assert.throws(() => prepareWorkoutSavePayload({
    startedAt: new Date(now + 10 * 60_000).toISOString(),
    duration: 10,
    completedExercises: [{ exerciseId: 1, sets: [{ setNumber: 1, reps: 10 }] }],
  }, now))

  // Empty sets rejected
  assert.throws(() => prepareWorkoutSavePayload({
    startedAt: new Date(now - 60_000).toISOString(),
    duration: 1,
    completedExercises: [{ exerciseId: 1, sets: [] }],
  }, now))
})

test('mergeExerciseProgress updates PRs accurately and handles bodyweight 0 without truthiness bugs', () => {
  assert.deepEqual(
    mergeExerciseProgress(
      { weight: '60.00', reps: 10, maxWeight: '80.00' },
      { exerciseId: 1, latestWeight: '70.00', latestReps: 8, maxWeight: '75.00' },
    ),
    { weight: '70.00', reps: 8, maxWeight: '80.00' },
  )

  assert.deepEqual(
    mergeExerciseProgress(
      { weight: '60.00', reps: 10, maxWeight: '80.00' },
      { exerciseId: 1, latestWeight: '85.50', latestReps: 5, maxWeight: '85.50' },
    ),
    { weight: '85.50', reps: 5, maxWeight: '85.50' },
  )

  assert.deepEqual(
    mergeExerciseProgress(
      { weight: '10.00', reps: 10, maxWeight: '10.00' },
      { exerciseId: 2, latestWeight: '0.00', latestReps: 15, maxWeight: '0.00' },
    ),
    { weight: '0.00', reps: 15, maxWeight: '10.00' },
  )
})

test('sanitizeSavedWorkoutSession recovers invalid start timestamps, paused rest NaN, and expired rest after leaving app', () => {
  const now = Date.parse('2026-12-06T12:30:00.000Z')

  assert.equal(sanitizeSavedWorkoutSession(null, now), null)
  assert.equal(sanitizeSavedWorkoutSession({ workoutStarted: false }, now), null)

  // Resumed session whose rest expired while user exited the app
  const expiredRest = sanitizeSavedWorkoutSession({
    workoutStarted: true,
    routineId: 3,
    actualStartTime: '2026-12-06T12:00:00.000Z',
    elapsedSeconds: 600,
    exercises: [
      {
        id: 10,
        name: 'Bench Press',
        targetSets: 3,
        sets: [
          { setNumber: 1, reps: '10', weight: '60,5', completed: true },
          { setNumber: 2, reps: '', weight: '', completed: false },
        ],
      },
    ],
    rest: { active: true, paused: false, endsAt: now - 15_000, remaining: 40 },
  }, now)

  assert(expiredRest)
  assert.equal(expiredRest.routineId, 3)
  assert.equal(expiredRest.elapsedSeconds, 1800)
  assert.equal(expiredRest.exercises[0].sets[0].reps, 10)
  assert.equal(expiredRest.exercises[0].sets[1].reps, undefined)
  assert.equal(expiredRest.rest.active, false)
  assert.equal(expiredRest.rest.remaining, 0)
  assert.equal(expiredRest.rest.expiredWhileAway, true)

  // Corrupted actualStartTime and missing paused remaining fall back safely
  const corrupted = sanitizeSavedWorkoutSession({
    workoutStarted: true,
    routineId: 'not-a-number',
    actualStartTime: 'Invalid Date',
    elapsedSeconds: 120,
    exercises: [{ id: 1, name: 'Squat', sets: [{ setNumber: 1, reps: 8, completed: true }] }],
    rest: { active: true, paused: true, endsAt: null },
  }, now)

  assert(corrupted)
  assert.equal(corrupted.routineId, undefined)
  assert.equal(corrupted.elapsedSeconds, 120)
  assert.equal(corrupted.rest.active, false)
  assert.equal(corrupted.rest.remaining, 0)
  assert.equal(corrupted.rest.expiredWhileAway, false)
})

test('computeWorkoutStreak handles consecutive weeks including DST boundaries and Sunday local dates', () => {
  // 2026-03-08 is US DST spring-forward week; 2026-11-01 is US DST fall-back week
  const now = new Date(2026, 2, 18, 10, 0, 0) // Wed Mar 18 2026
  const streak = computeWorkoutStreak([
    new Date(2026, 2, 16, 8, 0, 0),  // Mon Mar 16 (week 3)
    new Date(2026, 2, 10, 18, 0, 0), // Tue Mar 10 (week 2 - across DST)
    new Date(2026, 2, 8, 22, 0, 0),  // Sun Mar 8 (week 1 - Sunday belongs to Mar 2-8 week)
    new Date(2026, 1, 25, 9, 0, 0),  // Wed Feb 25 (week 0)
  ], now)

  assert.deepEqual(streak, {
    currentStreak: 4,
    bestStreak: 4,
    activeStreak: true,
    workedOutThisWeek: true,
  })

  // Missed current week, trained last week -> active streak preserved, workedOutThisWeek false
  const prevWeekOnly = computeWorkoutStreak([
    new Date(2026, 2, 10, 18, 0, 0),
    new Date(2026, 2, 3, 18, 0, 0),
  ], now)
  assert.deepEqual(prevWeekOnly, {
    currentStreak: 2,
    bestStreak: 2,
    activeStreak: true,
    workedOutThisWeek: false,
  })
})
