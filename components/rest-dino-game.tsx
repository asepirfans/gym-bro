'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react'
import {
  DINO_GAME_HEIGHT,
  DINO_GAME_WIDTH,
  DINO_GROUND_Y,
  DINO_HEIGHT,
  DINO_X,
  createDinoGameState,
  formatDinoScore,
  pauseDinoGame,
  releaseJump,
  requestJump,
  stepDinoGame,
  togglePauseDinoGame,
  type DinoGameState,
  type DinoObstacle,
  type DinoStatus,
} from '@/lib/dino-game'

const BEST_SCORE_STORAGE_KEY = 'gymbro_dino_best_score'

interface DinoPalette {
  bg: string
  ground: string
  dino: string
  headband: string
  eye: string
  obstacle: string
  obstacleAccent: string
  cloud: string
}

const LIGHT_PALETTE: DinoPalette = {
  bg: '#f6f0e6',
  ground: '#6f6257',
  dino: '#342b25',
  headband: '#ad4d31',
  eye: '#fffdf9',
  obstacle: '#61714e',
  obstacleAccent: '#ad4d31',
  cloud: '#e5dac8',
}

const DARK_PALETTE: DinoPalette = {
  bg: '#1c1713',
  ground: '#c2ad9a',
  dino: '#f5eadd',
  headband: '#e4a17d',
  eye: '#1c1713',
  obstacle: '#b3c69b',
  obstacleAccent: '#e4a17d',
  cloud: '#352b23',
}

function readBestScore(): number {
  try {
    const raw = localStorage.getItem(BEST_SCORE_STORAGE_KEY)
    const parsed = raw ? parseInt(raw, 10) : 0
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
  } catch {
    return 0
  }
}

function saveBestScore(score: number) {
  try {
    localStorage.setItem(BEST_SCORE_STORAGE_KEY, String(score))
  } catch {
    // Ignore storage write errors
  }
}

function drawDinoSprite(
  ctx: CanvasRenderingContext2D,
  x: number,
  bottomY: number,
  legFrame: number,
  isDead: boolean,
  isAirborne: boolean,
  palette: DinoPalette,
) {
  const px = Math.round(x)
  const py = Math.round(bottomY - DINO_HEIGHT)

  ctx.fillStyle = palette.dino
  // Head & snout
  ctx.fillRect(px + 10, py, 14, 10)
  ctx.fillRect(px + 10, py + 10, 10, 2)
  // Neck & torso
  ctx.fillRect(px + 6, py + 10, 12, 10)
  ctx.fillRect(px + 4, py + 14, 12, 8)
  // Tail
  ctx.fillRect(px, py + 14, 4, 6)
  ctx.fillRect(px + 2, py + 12, 3, 4)
  // Tiny arms
  ctx.fillRect(px + 18, py + 14, 4, 2)
  ctx.fillRect(px + 20, py + 16, 2, 2)

  // GymBro headband across forehead
  ctx.fillStyle = palette.headband
  ctx.fillRect(px + 10, py + 2, 14, 2)
  ctx.fillRect(px + 7, py + 3, 3, 2)

  // Eye
  ctx.fillStyle = palette.eye
  if (isDead) {
    ctx.fillRect(px + 14, py + 4, 4, 4)
    ctx.fillStyle = palette.headband
    ctx.fillRect(px + 15, py + 5, 2, 2)
  } else {
    ctx.fillRect(px + 15, py + 5, 2, 2)
  }

  // Legs
  ctx.fillStyle = palette.dino
  if (isAirborne || isDead) {
    ctx.fillRect(px + 6, py + 22, 3, 6)
    ctx.fillRect(px + 13, py + 22, 3, 6)
  } else if (legFrame === 0) {
    ctx.fillRect(px + 6, py + 22, 3, 6)
    ctx.fillRect(px + 6, py + 26, 5, 2)
    ctx.fillRect(px + 13, py + 22, 3, 3)
  } else {
    ctx.fillRect(px + 6, py + 22, 3, 3)
    ctx.fillRect(px + 13, py + 22, 3, 6)
    ctx.fillRect(px + 13, py + 26, 5, 2)
  }
}

function drawObstacle(ctx: CanvasRenderingContext2D, obs: DinoObstacle, palette: DinoPalette) {
  const x = Math.round(obs.x)
  const y = Math.round(obs.y)

  if (obs.kind === 'plate') {
    // Stacked bumper plates with center sleeve
    ctx.fillStyle = palette.obstacle
    ctx.fillRect(x, y + 6, obs.width, obs.height - 6)
    ctx.fillRect(x + 2, y + 2, obs.width - 4, 4)
    ctx.fillStyle = palette.obstacleAccent
    ctx.fillRect(x + 2, y + 10, obs.width - 4, 3)
    ctx.fillStyle = palette.ground
    ctx.fillRect(x + Math.floor(obs.width / 2) - 1, y, 3, 4)
    return
  }

  if (obs.kind === 'plates-tall') {
    // Tall weight plate stack
    ctx.fillStyle = palette.obstacle
    ctx.fillRect(x, y + 6, obs.width, obs.height - 6)
    ctx.fillRect(x + 2, y + 2, obs.width - 4, 5)
    ctx.fillStyle = palette.obstacleAccent
    ctx.fillRect(x + 2, y + 10, obs.width - 4, 3)
    ctx.fillRect(x + 2, y + 18, obs.width - 4, 3)
    ctx.fillStyle = palette.ground
    ctx.fillRect(x + Math.floor(obs.width / 2) - 1, y, 3, 4)
    return
  }

  if (obs.kind === 'kettlebell') {
    // Twin kettlebells side by side
    for (const offset of [0, 14]) {
      ctx.fillStyle = palette.ground
      ctx.fillRect(x + offset + 3, y, 6, 2)
      ctx.fillRect(x + offset + 2, y + 2, 2, 4)
      ctx.fillRect(x + offset + 8, y + 2, 2, 4)
      ctx.fillStyle = palette.obstacle
      ctx.fillRect(x + offset + 1, y + 6, 10, 11)
      ctx.fillRect(x + offset, y + 8, 12, 8)
      ctx.fillRect(x + offset + 2, y + 17, 8, 2)
      ctx.fillStyle = palette.obstacleAccent
      ctx.fillRect(x + offset + 3, y + 10, 6, 2)
    }
    return
  }

  // Flying barbell obstacle
  ctx.fillStyle = palette.ground
  ctx.fillRect(x + 4, y + 5, obs.width - 8, 2)
  ctx.fillStyle = palette.obstacle
  ctx.fillRect(x, y + 1, 5, 10)
  ctx.fillRect(x + obs.width - 5, y + 1, 5, 10)
  ctx.fillStyle = palette.obstacleAccent
  ctx.fillRect(x + 5, y + 3, 2, 6)
  ctx.fillRect(x + obs.width - 7, y + 3, 2, 6)
}

function drawScene(
  ctx: CanvasRenderingContext2D,
  state: DinoGameState,
  palette: DinoPalette,
  reducedMotion: boolean,
) {
  ctx.fillStyle = palette.bg
  ctx.fillRect(0, 0, DINO_GAME_WIDTH, DINO_GAME_HEIGHT)

  // Soft background clouds (stationary when reducedMotion is enabled)
  const cloudShift = reducedMotion ? 0 : (state.distance * 0.12) % (DINO_GAME_WIDTH + 60)
  ctx.fillStyle = palette.cloud
  for (const base of [80, 230]) {
    const cx = Math.round(((base - cloudShift) % (DINO_GAME_WIDTH + 60) + (DINO_GAME_WIDTH + 60)) % (DINO_GAME_WIDTH + 60) - 30)
    const cy = base === 80 ? 24 : 38
    ctx.fillRect(cx, cy, 24, 5)
    ctx.fillRect(cx + 5, cy - 3, 12, 3)
  }

  // Ground line & pebbles
  ctx.fillStyle = palette.ground
  ctx.fillRect(0, DINO_GROUND_Y, DINO_GAME_WIDTH, 2)
  const offset = Math.round(state.groundOffset)
  for (let gx = -offset; gx < DINO_GAME_WIDTH; gx += 24) {
    ctx.fillRect(gx + 3, DINO_GROUND_Y + 6, 6, 2)
    ctx.fillRect(gx + 15, DINO_GROUND_Y + 10, 3, 2)
  }

  // Obstacles
  for (const obs of state.obstacles) {
    drawObstacle(ctx, obs, palette)
  }

  // Dino
  const legFrame = Math.floor(state.legPhase) % 2
  const isAirborne = state.dinoY < DINO_GROUND_Y - 1
  drawDinoSprite(ctx, DINO_X, state.dinoY, legFrame, state.status === 'over', isAirborne, palette)
}

export interface RestDinoGameProps {
  isRestPaused: boolean
}

export default function RestDinoGame({ isRestPaused }: RestDinoGameProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const gameRef = useRef<DinoGameState>(createDinoGameState(0))
  const sfxRef = useRef<AudioContext | null>(null)

  const [status, setStatus] = useState<DinoStatus>('idle')
  const [score, setScore] = useState(0)
  const [bestScore, setBestScore] = useState(0)
  const [milestoneFlash, setMilestoneFlash] = useState(false)
  const [soundEnabled, setSoundEnabled] = useState(false)
  const [isDark, setIsDark] = useState(false)
  const [reducedMotion, setReducedMotion] = useState(false)

  const soundEnabledRef = useRef(soundEnabled)
  soundEnabledRef.current = soundEnabled
  const isDarkRef = useRef(isDark)
  isDarkRef.current = isDark
  const reducedMotionRef = useRef(reducedMotion)
  reducedMotionRef.current = reducedMotion

  const playSfx = useCallback((kind: 'jump' | 'milestone' | 'hit') => {
    if (!soundEnabledRef.current) return
    try {
      if (!sfxRef.current) sfxRef.current = new AudioContext()
      const ctx = sfxRef.current
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
      const now = ctx.currentTime
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'square'
      if (kind === 'jump') {
        osc.frequency.setValueAtTime(420, now)
        osc.frequency.exponentialRampToValueAtTime(640, now + 0.08)
        gain.gain.setValueAtTime(0.035, now)
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now)
        osc.stop(now + 0.09)
      } else if (kind === 'milestone') {
        osc.frequency.setValueAtTime(660, now)
        osc.frequency.setValueAtTime(880, now + 0.08)
        gain.gain.setValueAtTime(0.04, now)
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now)
        osc.stop(now + 0.2)
      } else {
        osc.frequency.setValueAtTime(220, now)
        osc.frequency.exponentialRampToValueAtTime(110, now + 0.14)
        gain.gain.setValueAtTime(0.045, now)
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now)
        osc.stop(now + 0.15)
      }
      osc.onended = () => {
        osc.disconnect()
        gain.disconnect()
      }
    } catch {
      // Audio is optional
    }
  }, [])

  const renderFrame = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const targetW = Math.round(DINO_GAME_WIDTH * dpr)
    const targetH = Math.round(DINO_GAME_HEIGHT * dpr)
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW
      canvas.height = targetH
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    drawScene(ctx, gameRef.current, isDarkRef.current ? DARK_PALETTE : LIGHT_PALETTE, reducedMotionRef.current)
  }, [])

  const syncHudFromState = useCallback((next: DinoGameState) => {
    setStatus(next.status)
    setScore(next.score)
    setBestScore(next.bestScore)
    setMilestoneFlash(next.milestoneFlashMs > 0)
  }, [])

  // Load saved best score, theme, and reduced-motion preference on mount
  useEffect(() => {
    const saved = readBestScore()
    gameRef.current = createDinoGameState(saved)
    setBestScore(saved)

    const syncTheme = () => {
      setIsDark(document.documentElement.classList.contains('dark'))
    }
    syncTheme()
    const observer = new MutationObserver(syncTheme)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    const syncMotion = () => setReducedMotion(motionQuery.matches)
    syncMotion()
    motionQuery.addEventListener('change', syncMotion)

    return () => {
      observer.disconnect()
      motionQuery.removeEventListener('change', syncMotion)
      void sfxRef.current?.close().catch(() => {})
      sfxRef.current = null
    }
  }, [])

  // Redraw immediately when theme or reduced-motion changes
  useEffect(() => {
    renderFrame()
  }, [isDark, reducedMotion, renderFrame])

  // Auto-pause when rest timer is paused or page goes to background
  useEffect(() => {
    if (isRestPaused && gameRef.current.status === 'running') {
      gameRef.current = pauseDinoGame(gameRef.current)
      syncHudFromState(gameRef.current)
      renderFrame()
    }
  }, [isRestPaused, renderFrame, syncHudFromState])

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden && gameRef.current.status === 'running') {
        gameRef.current = pauseDinoGame(gameRef.current)
        syncHudFromState(gameRef.current)
        renderFrame()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [renderFrame, syncHudFromState])

  // Main animation loop (only runs while status === 'running')
  useEffect(() => {
    if (status !== 'running') {
      renderFrame()
      return
    }

    let rafId = 0
    let lastTime = performance.now()
    let lastDisplayedScore = gameRef.current.score
    let lastDisplayedBest = gameRef.current.bestScore
    let lastFlashActive = gameRef.current.milestoneFlashMs > 0

    const loop = (now: number) => {
      const deltaMs = now - lastTime
      lastTime = now

      const { state: next, events } = stepDinoGame(gameRef.current, deltaMs, Math.random, {
        reducedMotion: reducedMotionRef.current,
      })
      gameRef.current = next

      if (events.jumped) playSfx('jump')
      if (events.scored100) playSfx('milestone')
      if (events.collided) {
        playSfx('hit')
        saveBestScore(next.bestScore)
      }

      if (next.score !== lastDisplayedScore) {
        lastDisplayedScore = next.score
        setScore(next.score)
      }
      if (next.bestScore !== lastDisplayedBest) {
        lastDisplayedBest = next.bestScore
        setBestScore(next.bestScore)
        saveBestScore(next.bestScore)
      }
      const flashActive = next.milestoneFlashMs > 0
      if (flashActive !== lastFlashActive) {
        lastFlashActive = flashActive
        setMilestoneFlash(flashActive)
      }

      renderFrame()

      if (next.status === 'running') {
        rafId = requestAnimationFrame(loop)
      } else {
        setStatus(next.status)
      }
    }

    rafId = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(rafId)
  }, [status, playSfx, renderFrame])

  const triggerJump = useCallback(() => {
    const { state: next, jumped } = requestJump(gameRef.current)
    gameRef.current = next
    if (jumped) playSfx('jump')
    syncHudFromState(next)
    renderFrame()
  }, [playSfx, renderFrame, syncHudFromState])

  const triggerRelease = useCallback(() => {
    gameRef.current = releaseJump(gameRef.current)
  }, [])

  const handleTogglePause = useCallback(() => {
    const next = togglePauseDinoGame(gameRef.current)
    gameRef.current = next
    syncHudFromState(next)
    renderFrame()
  }, [renderFrame, syncHudFromState])

  // Keyboard shortcuts (Space/ArrowUp to jump, P to pause) without hijacking form fields or unrelated buttons
  useEffect(() => {
    const isEditableElement = (el: Element | null) => {
      if (!el) return false
      const tag = el.tagName
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el as HTMLElement).isContentEditable
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableElement(document.activeElement)) return

      const active = document.activeElement as HTMLElement | null
      const isJumpControl = active?.dataset?.dinoJump === 'true'
      const onOtherInteractive =
        active &&
        !isJumpControl &&
        ['BUTTON', 'A', 'SUMMARY'].includes(active.tagName)

      if (event.code === 'ArrowUp' || (event.code === 'Space' && !onOtherInteractive)) {
        if (event.repeat) return
        event.preventDefault()
        triggerJump()
      } else if (
        event.key.toLowerCase() === 'p' &&
        !onOtherInteractive &&
        (gameRef.current.status === 'running' || gameRef.current.status === 'paused')
      ) {
        event.preventDefault()
        handleTogglePause()
      }
    }

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'ArrowUp' || event.code === 'Space') {
        triggerRelease()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [handleTogglePause, triggerJump, triggerRelease])

  const primaryLabel =
    status === 'running'
      ? 'Lompat'
      : status === 'paused'
        ? 'Lanjut game'
        : status === 'over'
          ? 'Main lagi'
          : 'Mulai & lompat'

  return (
    <div ref={containerRef} className="dino-break-shell" aria-label="Mini game Dino Break">
      <div className="dino-break-hud">
        <span className="dino-break-title">Dino Break</span>
        <div className="dino-break-scores" aria-live="polite">
          <span>Rekor {formatDinoScore(bestScore)}</span>
          <strong className={milestoneFlash ? 'is-milestone' : ''}>{formatDinoScore(score)}</strong>
        </div>
      </div>

      <button
        type="button"
        data-dino-jump="true"
        className="dino-break-stage"
        aria-label={
          status === 'running'
            ? `Area game Dino Break. Skor ${score}. Ketuk atau tekan Spasi untuk lompat.`
            : status === 'over'
              ? `Game selesai dengan skor ${score}. Ketuk atau tekan Spasi untuk main lagi.`
              : status === 'paused'
                ? 'Game dijeda. Ketuk untuk melanjutkan.'
                : 'Area game Dino Break siap dimainkan. Ketuk atau tekan Spasi untuk mulai lompat.'
        }
        onPointerDown={(event) => {
          event.preventDefault()
          triggerJump()
        }}
        onPointerUp={triggerRelease}
        onPointerCancel={triggerRelease}
        onClick={(event) => {
          if (event.detail === 0) triggerJump()
        }}
      >
        <canvas
          ref={canvasRef}
          width={DINO_GAME_WIDTH}
          height={DINO_GAME_HEIGHT}
          className="dino-break-canvas"
          aria-hidden="true"
        />
        {status !== 'running' && (
          <span className="dino-break-overlay" aria-hidden="true">
            {status === 'idle' && 'Ketuk area ini atau Spasi untuk lompat'}
            {status === 'paused' && 'Game dijeda'}
            {status === 'over' && `Nabrak beban. Skor ${score}`}
          </span>
        )}
      </button>

      <div className="dino-break-actions">
        <button
          type="button"
          data-dino-jump="true"
          className="dino-break-jump-btn"
          onPointerDown={(event) => {
            event.preventDefault()
            triggerJump()
          }}
          onPointerUp={triggerRelease}
          onPointerCancel={triggerRelease}
          onClick={(event) => {
            if (event.detail === 0) triggerJump()
          }}
        >
          {status === 'over' ? (
            <RotateCcw size={15} aria-hidden="true" />
          ) : status === 'paused' ? (
            <Play size={15} aria-hidden="true" />
          ) : null}
          {primaryLabel}
        </button>

        {(status === 'running' || status === 'paused') && (
          <button
            type="button"
            className="dino-break-icon-btn"
            onClick={handleTogglePause}
            aria-label={status === 'paused' ? 'Lanjutkan Dino Break' : 'Jeda Dino Break'}
            aria-pressed={status === 'paused'}
          >
            {status === 'paused' ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
          </button>
        )}

        <button
          type="button"
          className="dino-break-icon-btn"
          onClick={() => setSoundEnabled((prev) => !prev)}
          aria-label={soundEnabled ? 'Matikan suara game' : 'Aktifkan suara game'}
          aria-pressed={soundEnabled}
          title={soundEnabled ? 'Suara aktif' : 'Suara senyap'}
        >
          {soundEnabled ? <Volume2 size={16} aria-hidden="true" /> : <VolumeX size={16} aria-hidden="true" />}
        </button>
      </div>
    </div>
  )
}
