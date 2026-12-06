export const DINO_GAME_WIDTH = 320
export const DINO_GAME_HEIGHT = 128
export const DINO_GROUND_Y = 104
export const DINO_X = 34
export const DINO_WIDTH = 24
export const DINO_HEIGHT = 28

export const DINO_GRAVITY = 1960
export const DINO_JUMP_VELOCITY = -475
export const DINO_MIN_CUT_VELOCITY = -210
export const DINO_BASE_SPEED = 185
export const DINO_MAX_SPEED = 355
export const DINO_JUMP_BUFFER_MS = 110
export const DINO_HITBOX_INSET = 4

export type DinoStatus = 'idle' | 'running' | 'paused' | 'over'
export type ObstacleKind = 'plate' | 'plates-tall' | 'kettlebell' | 'barbell-fly'

export interface DinoObstacle {
  id: number
  kind: ObstacleKind
  x: number
  y: number
  width: number
  height: number
}

export interface DinoGameState {
  status: DinoStatus
  dinoY: number // bottom Y coordinate of the dino (rests at DINO_GROUND_Y)
  dinoVy: number
  jumpBufferMs: number
  legPhase: number
  obstacles: DinoObstacle[]
  nextObstacleId: number
  groundOffset: number
  distance: number
  score: number
  bestScore: number
  speed: number
  nextSpawnIn: number
  milestoneFlashMs: number
  lastMilestone: number
}

export interface DinoStepEvents {
  jumped: boolean
  scored100: boolean
  collided: boolean
}

export function formatDinoScore(score: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(score) ? score : 0))
  return String(Math.min(99_999, safe)).padStart(5, '0')
}

export function createDinoGameState(bestScore = 0): DinoGameState {
  const safeBest = Math.max(0, Math.floor(Number.isFinite(bestScore) ? bestScore : 0))
  return {
    status: 'idle',
    dinoY: DINO_GROUND_Y,
    dinoVy: 0,
    jumpBufferMs: 0,
    legPhase: 0,
    obstacles: [],
    nextObstacleId: 1,
    groundOffset: 0,
    distance: 0,
    score: 0,
    bestScore: safeBest,
    speed: DINO_BASE_SPEED,
    nextSpawnIn: 140,
    milestoneFlashMs: 0,
    lastMilestone: 0,
  }
}

export function isDinoGrounded(state: DinoGameState): boolean {
  return state.dinoY >= DINO_GROUND_Y - 0.5 && state.dinoVy >= 0
}

export function requestJump(state: DinoGameState): { state: DinoGameState; jumped: boolean } {
  if (state.status === 'idle') {
    return {
      state: {
        ...state,
        status: 'running',
        dinoY: DINO_GROUND_Y,
        dinoVy: DINO_JUMP_VELOCITY,
        jumpBufferMs: 0,
      },
      jumped: true,
    }
  }

  if (state.status === 'over') {
    const fresh = createDinoGameState(state.bestScore)
    return {
      state: {
        ...fresh,
        status: 'running',
        dinoVy: DINO_JUMP_VELOCITY,
      },
      jumped: true,
    }
  }

  if (state.status === 'paused') {
    return {
      state: {
        ...state,
        status: 'running',
      },
      jumped: false,
    }
  }

  if (isDinoGrounded(state)) {
    return {
      state: {
        ...state,
        dinoY: DINO_GROUND_Y,
        dinoVy: DINO_JUMP_VELOCITY,
        jumpBufferMs: 0,
      },
      jumped: true,
    }
  }

  return {
    state: {
      ...state,
      jumpBufferMs: DINO_JUMP_BUFFER_MS,
    },
    jumped: false,
  }
}

export function releaseJump(state: DinoGameState): DinoGameState {
  if (state.status !== 'running') return state
  if (state.dinoVy < DINO_MIN_CUT_VELOCITY) {
    return {
      ...state,
      dinoVy: DINO_MIN_CUT_VELOCITY,
    }
  }
  return state
}

export function togglePauseDinoGame(state: DinoGameState): DinoGameState {
  if (state.status === 'running') {
    return { ...state, status: 'paused', jumpBufferMs: 0 }
  }
  if (state.status === 'paused') {
    return { ...state, status: 'running' }
  }
  return state
}

export function pauseDinoGame(state: DinoGameState): DinoGameState {
  if (state.status !== 'running') return state
  return { ...state, status: 'paused', jumpBufferMs: 0 }
}

function createObstacle(id: number, score: number, random: () => number): DinoObstacle {
  const roll = random()
  let kind: ObstacleKind = 'plate'
  if (score >= 150 && roll > 0.78) {
    kind = 'barbell-fly'
  } else if (roll > 0.52) {
    kind = 'kettlebell'
  } else if (roll > 0.24) {
    kind = 'plates-tall'
  }

  if (kind === 'barbell-fly') {
    const highLane = random() > 0.5
    return {
      id,
      kind,
      x: DINO_GAME_WIDTH + 12,
      y: highLane ? DINO_GROUND_Y - 46 : DINO_GROUND_Y - 24,
      width: 28,
      height: 12,
    }
  }

  if (kind === 'kettlebell') {
    return {
      id,
      kind,
      x: DINO_GAME_WIDTH + 12,
      y: DINO_GROUND_Y - 19,
      width: 26,
      height: 19,
    }
  }

  if (kind === 'plates-tall') {
    return {
      id,
      kind,
      x: DINO_GAME_WIDTH + 12,
      y: DINO_GROUND_Y - 28,
      width: 16,
      height: 28,
    }
  }

  return {
    id,
    kind: 'plate',
    x: DINO_GAME_WIDTH + 12,
    y: DINO_GROUND_Y - 22,
    width: 14,
    height: 22,
  }
}

export function hasObstacleCollision(state: DinoGameState): boolean {
  const dinoLeft = DINO_X + DINO_HITBOX_INSET
  const dinoRight = DINO_X + DINO_WIDTH - DINO_HITBOX_INSET
  const dinoTop = state.dinoY - DINO_HEIGHT + DINO_HITBOX_INSET
  const dinoBottom = state.dinoY - 2

  for (const obs of state.obstacles) {
    const obsLeft = obs.x + 3
    const obsRight = obs.x + obs.width - 3
    const obsTop = obs.y + 3
    const obsBottom = obs.y + obs.height - 2

    if (
      dinoRight > obsLeft &&
      dinoLeft < obsRight &&
      dinoBottom > obsTop &&
      dinoTop < obsBottom
    ) {
      return true
    }
  }

  return false
}

export function stepDinoGame(
  state: DinoGameState,
  deltaMs: number,
  random: () => number = Math.random,
  options?: { reducedMotion?: boolean },
): { state: DinoGameState; events: DinoStepEvents } {
  const events: DinoStepEvents = { jumped: false, scored100: false, collided: false }
  if (state.status !== 'running') {
    return { state, events }
  }

  // Clamp frame delta to avoid tunneling when a tab wakes from background.
  const clampedMs = Math.min(Math.max(deltaMs, 0), 50)
  const dt = clampedMs / 1000
  if (dt <= 0) {
    return { state, events }
  }

  const maxSpeed = options?.reducedMotion ? 240 : DINO_MAX_SPEED
  const speedRamp = options?.reducedMotion ? 0.12 : 0.22
  const speed = Math.min(maxSpeed, DINO_BASE_SPEED + state.score * speedRamp)

  let dinoVy = state.dinoVy + DINO_GRAVITY * dt
  let dinoY = state.dinoY + dinoVy * dt
  let jumpBufferMs = Math.max(0, state.jumpBufferMs - clampedMs)

  if (dinoY >= DINO_GROUND_Y) {
    dinoY = DINO_GROUND_Y
    dinoVy = 0
    if (jumpBufferMs > 0) {
      dinoVy = DINO_JUMP_VELOCITY
      jumpBufferMs = 0
      events.jumped = true
    }
  }

  const dx = speed * dt
  const distance = state.distance + dx
  const score = Math.floor(distance / 18)
  const bestScore = Math.max(state.bestScore, score)

  const currentMilestone = Math.floor(score / 100)
  let milestoneFlashMs = Math.max(0, state.milestoneFlashMs - clampedMs)
  let lastMilestone = state.lastMilestone
  if (currentMilestone > lastMilestone && score >= 100) {
    lastMilestone = currentMilestone
    milestoneFlashMs = options?.reducedMotion ? 0 : 700
    events.scored100 = true
  }

  const movedObstacles = state.obstacles
    .map((obs) => ({ ...obs, x: obs.x - dx }))
    .filter((obs) => obs.x + obs.width > -12)

  let nextSpawnIn = state.nextSpawnIn - dx
  let nextObstacleId = state.nextObstacleId
  if (nextSpawnIn <= 0) {
    movedObstacles.push(createObstacle(nextObstacleId++, score, random))
    const minGap = Math.max(108, speed * 0.62)
    const variance = 95 + random() * 90
    nextSpawnIn = minGap + variance
  }

  const groundOffset = (state.groundOffset + dx) % 24
  const legPhase = dinoY >= DINO_GROUND_Y ? (state.legPhase + dt * (speed / 18)) % 2 : 0

  const nextState: DinoGameState = {
    ...state,
    dinoY,
    dinoVy,
    jumpBufferMs,
    legPhase,
    obstacles: movedObstacles,
    nextObstacleId,
    groundOffset,
    distance,
    score,
    bestScore,
    speed,
    nextSpawnIn,
    milestoneFlashMs,
    lastMilestone,
  }

  if (hasObstacleCollision(nextState)) {
    events.collided = true
    return {
      state: {
        ...nextState,
        status: 'over',
        jumpBufferMs: 0,
      },
      events,
    }
  }

  return { state: nextState, events }
}
