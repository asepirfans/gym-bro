import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DINO_GROUND_Y,
  DINO_X,
  createDinoGameState,
  formatDinoScore,
  hasObstacleCollision,
  isDinoGrounded,
  pauseDinoGame,
  releaseJump,
  requestJump,
  stepDinoGame,
  togglePauseDinoGame,
} from '../lib/dino-game.ts'

test('dino starts on first jump, clears tall obstacle height, and lands back on ground', () => {
  let state = createDinoGameState(25)
  assert.equal(state.status, 'idle')
  assert.equal(state.bestScore, 25)
  assert.equal(isDinoGrounded(state), true)

  const started = requestJump(state)
  assert.equal(started.jumped, true)
  state = started.state
  assert.equal(state.status, 'running')

  let minDinoY = state.dinoY
  for (let frame = 0; frame < 45; frame++) {
    const stepped = stepDinoGame(state, 16, () => 0.1)
    state = stepped.state
    if (state.dinoY < minDinoY) minDinoY = state.dinoY
    if (frame > 5 && isDinoGrounded(state)) break
  }

  // Apex clearance should comfortably clear the tallest 28px obstacle
  const jumpHeight = DINO_GROUND_Y - minDinoY
  assert.ok(jumpHeight > 45 && jumpHeight < 65, `Expected jump height ~55px, got ${jumpHeight}`)
  assert.equal(state.dinoY, DINO_GROUND_Y)
  assert.equal(isDinoGrounded(state), true)
})

test('jump buffering triggers an automatic jump upon landing and releaseJump shortens hop', () => {
  let state = requestJump(createDinoGameState()).state
  // Early release shortens upward velocity
  state = releaseJump(state)
  assert.ok(state.dinoVy >= -210)

  // Advance until descending near ground
  for (let i = 0; i < 20; i++) {
    state = stepDinoGame(state, 16, () => 0.1).state
    if (state.dinoVy > 0 && state.dinoY > DINO_GROUND_Y - 12) break
  }

  // Press jump just before touching ground -> buffered
  const buffered = requestJump(state)
  assert.equal(buffered.jumped, false)
  state = buffered.state
  assert.ok(state.jumpBufferMs > 0)

  // Step until landing triggers the buffered jump
  let autoJumped = false
  for (let i = 0; i < 10; i++) {
    const res = stepDinoGame(state, 16, () => 0.1)
    state = res.state
    if (res.events.jumped) {
      autoJumped = true
      break
    }
  }
  assert.equal(autoJumped, true)
  assert.ok(state.dinoVy < 0)
})

test('collision detection triggers game over and restart preserves best score', () => {
  const base = createDinoGameState(12)
  const collidingState = {
    ...base,
    status: 'running',
    score: 48,
    bestScore: 48,
    obstacles: [
      { id: 1, kind: 'plate', x: DINO_X + 6, y: DINO_GROUND_Y - 22, width: 14, height: 22 },
    ],
  }
  assert.equal(hasObstacleCollision(collidingState), true)

  const afterCrash = stepDinoGame(collidingState, 16, () => 0.5)
  assert.equal(afterCrash.events.collided, true)
  assert.equal(afterCrash.state.status, 'over')
  assert.equal(afterCrash.state.bestScore, 48)

  // Jumping over the obstacle clears it safely
  const airborneState = {
    ...collidingState,
    dinoY: DINO_GROUND_Y - 35,
  }
  assert.equal(hasObstacleCollision(airborneState), false)

  // Restart from game over keeps bestScore and resets current run
  const restarted = requestJump(afterCrash.state)
  assert.equal(restarted.jumped, true)
  assert.equal(restarted.state.status, 'running')
  assert.equal(restarted.state.score, 0)
  assert.equal(restarted.state.bestScore, 48)
  assert.equal(restarted.state.obstacles.length, 0)
})

test('pause freezes movement and score, resume continues cleanly, and score formats to 5 digits', () => {
  let state = requestJump(createDinoGameState()).state
  state = stepDinoGame(state, 32, () => 0.5).state
  const paused = pauseDinoGame(state)
  assert.equal(paused.status, 'paused')

  const stillPaused = stepDinoGame(paused, 50, () => 0.5).state
  assert.equal(stillPaused.distance, paused.distance)
  assert.equal(stillPaused.dinoY, paused.dinoY)

  const resumed = togglePauseDinoGame(stillPaused)
  assert.equal(resumed.status, 'running')
  const moved = stepDinoGame(resumed, 32, () => 0.5).state
  assert.ok(moved.distance > resumed.distance)

  assert.equal(formatDinoScore(0), '00000')
  assert.equal(formatDinoScore(42), '00042')
  assert.equal(formatDinoScore(123456), '99999')
  assert.equal(formatDinoScore(-5), '00000')
})

test('milestone event fires at 100 points and reduced motion caps speed and flash', () => {
  let state = {
    ...requestJump(createDinoGameState()).state,
    dinoY: DINO_GROUND_Y,
    dinoVy: 0,
    distance: 1795,
    score: 99,
    nextSpawnIn: 999,
  }

  const normal = stepDinoGame(state, 50, () => 0.5)
  assert.equal(normal.events.scored100, true)
  assert.ok(normal.state.score >= 100)
  assert.ok(normal.state.milestoneFlashMs > 0)

  const reduced = stepDinoGame({ ...state, score: 1500 }, 50, () => 0.5, { reducedMotion: true })
  assert.equal(reduced.state.milestoneFlashMs, 0)
  assert.ok(reduced.state.speed <= 240)
})
