import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildAddedSetFromHistory,
  buildInitialSetsFromHistory,
  formatEditableWeight,
  groupPreviousSets,
  previousWorkoutSetsQuery,
} from '../lib/workout-history.ts'

test('previous sets preserve set order, bodyweight zero, and exercise boundaries', () => {
  assert.deepEqual(groupPreviousSets([
    { exerciseId: 1, setNumber: 1, reps: 10, weight: '0' },
    { exerciseId: 1, setNumber: 2, reps: 8, weight: '60.00' },
    { exerciseId: 2, setNumber: 1, reps: null, weight: null },
  ]), {
    1: [{ setNumber: 1, reps: 10, weight: '0' }, { setNumber: 2, reps: 8, weight: '60.00' }],
    2: [{ setNumber: 1, reps: undefined, weight: undefined }],
  })
  assert.deepEqual(groupPreviousSets([]), {})
})

test('initial sets pre-fill weight and reps from previous history before template defaults', () => {
  assert.equal(formatEditableWeight('60.00'), '60')
  assert.equal(formatEditableWeight('62.50'), '62.5')
  assert.equal(formatEditableWeight('0.00'), '0')
  assert.equal(formatEditableWeight(null), undefined)

  // Routine with previous workout history: history overrides stale template values
  const fromHistory = buildInitialSetsFromHistory({
    targetSets: 4,
    templateReps: 10,
    templateWeight: '45.00',
    previousSets: [
      { setNumber: 1, reps: 10, weight: '60.00' },
      { setNumber: 2, reps: 8, weight: '62.50' },
      { setNumber: 3, reps: 6, weight: '65.00' },
    ],
    fallbackDefaultReps: 10,
  })
  assert.deepEqual(fromHistory, [
    { setNumber: 1, reps: 10, weight: '60', completed: false, previousReps: 10, previousWeight: '60' },
    { setNumber: 2, reps: 8, weight: '62.5', completed: false, previousReps: 8, previousWeight: '62.5' },
    { setNumber: 3, reps: 6, weight: '65', completed: false, previousReps: 6, previousWeight: '65' },
    { setNumber: 4, reps: 6, weight: '65', completed: false, previousReps: undefined, previousWeight: undefined },
  ])

  // Routine without history: uses template values cleanly formatted
  const fromTemplate = buildInitialSetsFromHistory({
    targetSets: 2,
    templateReps: 12,
    templateWeight: '40.00',
    previousSets: [],
    fallbackDefaultReps: 10,
  })
  assert.deepEqual(fromTemplate, [
    { setNumber: 1, reps: 12, weight: '40', completed: false, previousReps: undefined, previousWeight: undefined },
    { setNumber: 2, reps: 12, weight: '40', completed: false, previousReps: undefined, previousWeight: undefined },
  ])

  // Quick workout / added exercise with bodyweight history
  const quickBodyweight = buildInitialSetsFromHistory({
    previousSets: [
      { setNumber: 1, reps: 15, weight: undefined },
      { setNumber: 2, reps: 12, weight: '0.00' },
    ],
  })
  assert.deepEqual(quickBodyweight, [
    { setNumber: 1, reps: 15, weight: undefined, completed: false, previousReps: 15, previousWeight: undefined },
    { setNumber: 2, reps: 12, weight: '0', completed: false, previousReps: 12, previousWeight: '0' },
  ])

  // Adding set 4 uses exact history for set 4 if present, else carries forward last current set
  assert.deepEqual(
    buildAddedSetFromHistory({
      nextSetNumber: 4,
      lastCurrentSet: { reps: 10, weight: '60' },
      previousSets: [
        { setNumber: 1, reps: 10, weight: '60.00' },
        { setNumber: 4, reps: 6, weight: '70.00' },
      ],
    }),
    { setNumber: 4, reps: 6, weight: '70', completed: false, previousReps: 6, previousWeight: '70' },
  )

  assert.deepEqual(
    buildAddedSetFromHistory({
      nextSetNumber: 4,
      lastCurrentSet: { reps: 10, weight: '62.5' },
      previousSets: [{ setNumber: 1, reps: 10, weight: '60.00' }],
    }),
    { setNumber: 4, reps: 10, weight: '62.5', completed: false, previousReps: undefined, previousWeight: undefined },
  )
})

test('batch query chooses the latest completed session per exercise and isolates users', { skip: !process.env.DATABASE_URL }, async () => {
  const { Pool } = await import('pg')
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  try {
    // VALUES fixtures are read-only and shadow the real tables for this statement.
    const fixtures = `WITH workout(id, userid, completedat) AS (VALUES
      (1, 'fixture-a', '2026-11-01'::timestamp),
      (2, 'fixture-a', '2026-11-02'::timestamp),
      (3, 'fixture-b', '2026-11-03'::timestamp),
      (4, 'fixture-a', NULL::timestamp)
    ), "workoutSet"(workoutid, exerciseid, setnumber, reps, weight) AS (VALUES
      (1, 10, 1, 10, '50'), (1, 20, 1, 12, '0'),
      (2, 10, 1, 8, '60'), (2, 10, 2, 6, '60'),
      (3, 20, 1, 10, '200'), (4, 20, 1, 10, '300')
    ),`
    const query = fixtures + previousWorkoutSetsQuery.replace(/^\s*WITH\s+/, '')
    const result = await pool.query(query, ['fixture-a', [10, 20, 30]])
    assert.deepEqual(result.rows, [
      { exerciseId: 10, setNumber: 1, reps: 8, weight: '60' },
      { exerciseId: 10, setNumber: 2, reps: 6, weight: '60' },
      { exerciseId: 20, setNumber: 1, reps: 12, weight: '0' },
    ])
  } finally { await pool.end() }
})
