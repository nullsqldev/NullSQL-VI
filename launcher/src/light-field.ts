/** The NullSQL signature: the N of the logo drawn by columns of light on the home screen.
 * It draws itself once, answers the pointer, and fills up while shaders are prepared. */
import { LOGO_LETTER, LOGO_PLATE } from './logo'

const PITCH = 7
const BAR = 3
const REVEAL_MS = 1100

interface Run { top: number; bottom: number; letter: boolean; shade?: CanvasGradient }
interface Column { x: number; runs: Run[]; foot: number; beam?: CanvasGradient }

/** Where the light has risen to, from 0 (dark) to 1 (lit). Full when nothing is being prepared. */
let level = 1
let revealed = false
let stop: (() => void) | undefined
let repaint: (() => void) | undefined

/** Runs of one column that fall inside a shape, read from its alpha mask. */
function runsOf(mask: Uint8ClampedArray, width: number, height: number, x: number, letter: boolean): Run[] {
  const runs: Run[] = []
  let top = -1
  for (let y = 0; y <= height; y++) {
    const inside = y < height && mask[(y * width + x) * 4 + 3] > 127
    if (inside && top < 0) top = y
    if (!inside && top >= 0) {
      if (y - top > 2) runs.push({ top, bottom: y, letter })
      top = -1
    }
  }
  return runs
}

function maskOf(path: string, width: number, height: number, size: number, left: number, top: number): Uint8ClampedArray | undefined {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const draw = canvas.getContext('2d', { willReadFrequently: true })
  if (!draw) return
  draw.translate(left, top)
  draw.scale(size / 363, size / 363)
  draw.translate(-588, -545)
  draw.fill(new Path2D(path))
  return draw.getImageData(0, 0, width, height).data
}

function build(width: number, height: number): Column[] {
  const size = Math.min(height * 0.72, width * 0.84)
  const left = (width - size) / 2
  const top = height * 0.09
  const plate = maskOf(LOGO_PLATE, width, height, size, left, top)
  const letter = maskOf(LOGO_LETTER, width, height, size, left, top)
  if (!plate || !letter) return []
  const columns: Column[] = []
  for (let x = Math.round(left % PITCH); x < width; x += PITCH) {
    const lit = runsOf(letter, width, height, x, true)
    const around = runsOf(plate, width, height, x, false)
    if (around.length) columns.push({ x, runs: [...around, ...lit], foot: lit.length ? lit[lit.length - 1].bottom : 0 })
  }
  return columns
}

export function setLightLevel(value: number | null): void {
  const next = value === null ? 1 : Math.min(1, Math.max(0, value))
  if (next === level) return
  level = next
  repaint?.()
}

export function mountLightField(canvas: HTMLCanvasElement | null): void {
  stop?.()
  stop = repaint = undefined
  const context = canvas?.getContext('2d')
  if (!canvas || !context) return
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const styles = getComputedStyle(canvas)
  const accent = styles.getPropertyValue('--accent').trim()
  const light = styles.getPropertyValue('--fg').trim()
  let columns: Column[] = []
  let width = 0
  let height = 0
  let pointer: number | undefined
  let near = 0
  let frame = 0
  const started = performance.now()
  const instant = still || revealed
  revealed = true

  const paint = (now: number) => {
    frame = 0
    if (!canvas.isConnected) return stop?.()
    const progress = instant ? 1 : Math.min(1, (now - started) / REVEAL_MS)
    const target = pointer === undefined ? 0 : 1
    near = still ? 0 : near + (target - near) * 0.14
    if (Math.abs(target - near) < 0.01) near = target
    context.clearRect(0, 0, width, height)
    const middle = width / 2
    for (const { x, runs, foot, beam } of columns) {
      // Columns open from the centre outwards.
      const delay = Math.abs(x - middle) / width
      const open = 1 - (1 - Math.min(1, Math.max(0, (progress - delay * 0.8) / 0.6))) ** 3
      if (!open) continue
      const glow = pointer === undefined && !near ? 0 : near * Math.exp(-(((x - (pointer ?? x)) / 70) ** 2))
      for (const run of runs) {
        const centre = (run.top + run.bottom) / 2
        const half = (run.bottom - run.top) / 2 * open
        const from = centre - half
        const to = centre + half
        if (!run.letter) {
          context.globalAlpha = 0.17 + glow * 0.16
          context.fillStyle = accent
          context.fillRect(x, from, 1, to - from)
          continue
        }
        const line = height * (0.83 - 0.74 * level)
        const cut = level >= 1 ? from : Math.min(to, Math.max(from, line))
        context.fillStyle = accent
        context.globalAlpha = 0.28
        context.fillRect(x - 1, from, BAR, cut - from)
        context.fillStyle = run.shade!
        context.globalAlpha = 0.92
        context.fillRect(x - 1 - glow, cut, BAR + glow * 2, to - cut)
      }
      if (beam && level > 0) {
        // Each lit column casts its light to the bottom of the screen.
        context.fillStyle = beam
        context.globalAlpha = (0.5 + glow * 0.4) * open
        context.fillRect(x, foot + 6, 1, (height - foot) * open)
      }
    }
    context.globalAlpha = 1
    if (progress < 1 || near !== target) ask()
    else if (!target) pointer = undefined
  }
  /** Gradients stay the same until the size changes, so they are made once and not on every frame. */
  const shadeColumns = () => {
    for (const column of columns) {
      for (const run of column.runs) {
        if (!run.letter) continue
        run.shade = context.createLinearGradient(0, run.top, 0, run.bottom)
        run.shade.addColorStop(0, light)
        run.shade.addColorStop(0.55, accent)
        run.shade.addColorStop(1, accent)
      }
      if (!column.foot) continue
      column.beam = context.createLinearGradient(0, column.foot, 0, height)
      column.beam.addColorStop(0, accent)
      column.beam.addColorStop(1, 'transparent')
    }
  }
  const ask = () => { frame ||= requestAnimationFrame(paint) }
  repaint = ask

  const observer = new ResizeObserver(() => {
    const box = canvas.getBoundingClientRect()
    const ratio = window.devicePixelRatio || 1
    width = Math.round(box.width)
    height = Math.round(box.height)
    if (!width || !height) return
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    columns = build(width, height)
    shadeColumns()
    paint(performance.now())
  })
  observer.observe(canvas)
  const stage = canvas.parentElement!
  const move = (event: PointerEvent) => {
    if (still) return
    pointer = event.clientX - canvas.getBoundingClientRect().left
    ask()
  }
  const leave = () => {
    pointer = undefined
    ask()
  }
  stage.addEventListener('pointermove', move, { passive: true })
  stage.addEventListener('pointerleave', leave)
  stop = () => {
    cancelAnimationFrame(frame)
    observer.disconnect()
    stage.removeEventListener('pointermove', move)
    stage.removeEventListener('pointerleave', leave)
  }
}
