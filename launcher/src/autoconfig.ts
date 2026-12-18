import { evaluateConfigFit, type ConfigFit } from './budget'
import type { Config, Hardware, LaunchOptions, SystemSummary, Values } from './types'

export type Goal = 'performance' | 'balanced' | 'quality'
export type Tier = 'entry' | 'mid' | 'high' | 'ultra'

export interface Display {
  width: number
  height: number
  /** The primary display's current refresh rate, when Windows reports one. */
  hz: number | null
}

/** What the analysis learns about the PC. */
export interface PcProfile {
  gpu: string
  vramGb: number
  ramGb: number | null
  threads: number
  nvidia: boolean
  /** DLSS and its frame generation need an RTX card; a GTX card falls back to FSR. */
  dlss: boolean
  tier: Tier
  /** Rough compute class of the graphics card, 1 (entry) to 5 (top), read from its model name. */
  power: number
  cpuLimited: boolean
  display: Display | null
}

export interface PlanLine {
  key: string
  label: string
  value: string
  /** Where the value is stored. */
  target: 'launch' | 'setting'
}

export interface Note {
  text: string
  params?: (string | number)[]
}

export interface Plan {
  goal: Goal
  launch: Partial<LaunchOptions>
  settings: Values
  fit: ConfigFit
  lines: PlanLine[]
  notes: Note[]
}

/** What the player answered. Every answer has 'auto', which leaves the choice to the analysis. */
export interface Preferences {
  /** Output size: the screen's own, or a height the player asked for. */
  resolution: 'auto' | '1080' | '1440' | '2160'
  /** Generated frames: as many as the goal allows, or a set amount. */
  frames: 'auto' | 'max' | 'medium' | 'low'
  /** Upscaler: a sharper picture (renders more pixels) or more speed (renders fewer). */
  sharpness: 'auto' | 'sharp' | 'fast'
  /** When video memory runs short, what to give up last. */
  keep: 'auto' | 'resolution' | 'frames'
  /** Crowds, traffic and draw distance. */
  world: 'auto' | 'full' | 'light'
  /** Motion blur and depth of field. */
  effects: 'auto' | 'on' | 'off'
  /** How close to the video memory limit the config may go. */
  memory: 'auto' | 'safe' | 'push'
}

export const autoPreferences: Preferences = {
  resolution: 'auto', frames: 'auto', sharpness: 'auto', keep: 'auto', world: 'auto', effects: 'auto', memory: 'auto',
}

export interface PlanContext {
  hw: Hardware | undefined
  config: Config
  /** The settings as they are now, so the memory estimate starts from the player's own choices. */
  current: Values
  /** Settings the player fixed in Settings: they are left out of the plan. */
  pinned?: readonly string[]
  /** The sizes the game offers, as "WxH". */
  resolutions?: readonly string[]
  /** The player's answers; missing ones count as 'auto'. */
  prefs?: Partial<Preferences>
}

type Knobs = {
  console: 'series-s' | 'series-x'
  res: string
  /** How many modes below the best one the budget allows: 0 or 1. */
  shift: number
  fg: number
  draw: string
  density: string
  blur: 'off' | 'default'
}

const fallbackSizes = ['3840x2160', '2560x1440', '1920x1080', '1664x936', '1280x720']
/** Share of the output size each mode renders at, best picture first. Native is left to the player. */
const modeScale: [string, number][] = [
  ['ultra quality', 0.77], ['quality', 2 / 3], ['balanced', 0.58], ['performance', 0.5], ['ultra performance', 1 / 3],
]
/** The game runs at about 30 FPS, so generated frames are always on. 6x is as far as the MFG Unlocker goes. */
const goalMultiplier: Record<Goal, number> = { performance: 6, balanced: 5, quality: 4 }
/** The least generated frames ever used. */
const minMultiplier = 2
const framesAnswer: Record<Exclude<Preferences['frames'], 'auto'>, number> = { max: 6, medium: 4, low: 2 }
/** How much the sharpness answer scales the pixels the upscaler may render. */
const sharpnessLoad: Record<Preferences['sharpness'], number> = { auto: 1, sharp: 1.6, fast: 0.6 }
/** Headroom kept under the video memory budget, by answer. Pushing still leaves room for textures one level down. */
const memoryMargin: Record<Preferences['memory'], number> = { auto: 0.25, safe: 0.6, push: 0.15 }
/** Room textures need before they go up a level, scaled by the memory answer. */
const memoryTextureRoom: Record<Preferences['memory'], number> = { auto: 1, safe: 1.6, push: 0.5 }
/** Pixels per frame the upscaler may render, by goal, relative to what the card can carry. */
const goalLoad: Record<Goal, number> = { performance: 0.7, balanced: 1, quality: 1.35 }
const baseRenderPixels = 0.6e6
const topRenderPixels = 3.2e6

export function classify(vramGb: number): Tier {
  if (vramGb < 7.5) return 'entry'
  if (vramGb < 11) return 'mid'
  if (vramGb < 15) return 'high'
  return 'ultra'
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

/** A rough 1 to 5 score from the model name. Unknown names fall back to the video memory. */
export function gpuPower(name: string, vramGb: number): number {
  const byVram = vramGb < 6 ? 1 : vramGb < 10 ? 2 : vramGb < 14 ? 3 : vramGb < 20 ? 4 : 5
  const digitClass = (digit: number) => digit <= 5 ? 1 : digit === 6 ? 2 : digit === 7 ? 3 : digit === 8 ? 4 : 5
  let score: number | undefined
  const nvidia = /\b(?:RTX|GTX)\s*(\d{2})(\d{2})\b/i.exec(name)
  const amd = /\bRX\s*(\d)(\d)(\d)(\d)/i.exec(name)
  const arc = /\bArc\b.*?\b[AB](\d)(\d{2})\b/i.exec(name)
  if (nvidia) {
    const generation = Number(nvidia[1])
    score = digitClass(Number(nvidia[2].charAt(0)))
    if (/\bTi\b/i.test(name)) score += 0.5
    if (/\bSUPER\b/i.test(name)) score += 0.3
    if (generation <= 20) score -= 0.5
    if (generation >= 50) score += 0.4
  } else if (amd) {
    score = digitClass(Number(amd[1] === '9' ? amd[3] : amd[2]))
    if (/\bXT(?:X)?\b/i.test(name)) score += 0.5
    if (amd[1] === '9') score += 0.3
  } else if (arc) {
    score = arc[1] === '3' ? 1 : arc[1] === '5' ? 2 : 2.5
  }
  if (score === undefined) return byVram
  if (/laptop|max-q|mobile/i.test(name)) score -= 0.7
  return clamp(score, 1, 5)
}

export function readPc(hw: Hardware | undefined, system: SystemSummary | undefined): PcProfile {
  const vramGb = (hw?.vramBytes ?? 0) / 2 ** 30
  const ramGb = system?.ramBytes ? system.ramBytes / 2 ** 30 : null
  const threads = hw?.logicalCores ?? 0
  const nvidia = hw?.vendorId === 0x10de || ['turing', 'ampere', 'ada', 'blackwell'].includes(hw?.arch ?? '')
  const gpu = hw?.gpu ?? ''
  const width = system?.displayWidth ?? 0
  const height = system?.displayHeight ?? 0
  return {
    gpu,
    vramGb,
    ramGb,
    threads,
    nvidia,
    dlss: nvidia && /rtx/i.test(gpu),
    tier: classify(vramGb),
    power: gpuPower(gpu, vramGb),
    // Crowds and traffic are simulated on the CPU: a weak CPU or little RAM needs fewer of them.
    cpuLimited: (threads > 0 && threads < 8) || (ramGb !== null && ramGb < 15),
    display: width > 0 && height > 0 ? { width, height, hz: system?.refreshHz ?? null } : null,
  }
}

function parseSize(size: string): [number, number] | undefined {
  const match = /^(\d+)x(\d+)$/.exec(size)
  return match ? [Number(match[1]), Number(match[2])] : undefined
}

const pixels = (size: string) => (parseSize(size) ?? [0, 0]).reduce((a, b) => a * b, 1)
const aspect = (size: [number, number]) => size[0] / size[1]
const sameShape = (a: string, b: string) => {
  const [first, second] = [parseSize(a), parseSize(b)]
  return !!first && !!second && Math.abs(aspect(first) / aspect(second) - 1) < 0.03
}

/** The output size for a screen: its own size when the game lists it, else the closest one that fits. */
export function outputFor(display: Display, sizes: readonly string[]): string {
  const native = `${display.width}x${display.height}`
  const fits = sizes.filter(size => {
    const parsed = parseSize(size)
    return parsed && parsed[0] <= display.width && parsed[1] <= display.height
  })
  const alike = fits.filter(size => sameShape(size, native))
  const pool = alike.length ? alike : fits
  const best = [...pool].sort((a, b) => pixels(b) - pixels(a))[0]
  return best ?? [...sizes].sort((a, b) => pixels(a) - pixels(b))[0] ?? '1920x1080'
}

/** The size the player asked for: that height, in the screen's shape when the game lists one, else 16:9. */
export function sizeForAnswer(answer: Preferences['resolution'], display: Display | null, sizes: readonly string[]): string | undefined {
  if (answer === 'auto') return undefined
  const height = Number(answer)
  const tall = sizes.filter(size => parseSize(size)?.[1] === height)
  const native = display ? `${display.width}x${display.height}` : ''
  return tall.find(size => native && sameShape(size, native))
    ?? tall.find(size => sameShape(size, '1920x1080'))
    ?? tall[0]
}

/** The next smaller size with the same shape as `size` (or any smaller one when none matches). */
function stepDown(size: string, sizes: readonly string[]): string | undefined {
  const smaller = sizes.filter(other => pixels(other) < pixels(size))
  const alike = smaller.filter(other => sameShape(other, size))
  const pool = alike.length ? alike : smaller
  return [...pool].sort((a, b) => pixels(b) - pixels(a))[0]
}

function renderBudget(power: number, goal: Goal): number {
  const curve = baseRenderPixels * (topRenderPixels / baseRenderPixels) ** ((clamp(power, 1, 5) - 1) / 4)
  return curve * goalLoad[goal]
}

/** The best mode whose render size stays inside the budget, `shift` steps lighter. */
function chooseMode(output: string, budget: number, shift = 0): string {
  const px = pixels(output)
  const index = modeScale.findIndex(([, scale]) => px * scale * scale <= budget * 1.08)
  return modeScale[Math.min(modeScale.length - 1, (index < 0 ? modeScale.length - 1 : index) + shift)][0]
}

/** The frame generation multiplier for a goal. The screen's refresh rate does not lower it: the game itself is slow. */
export function frameMultiplier(goal: Goal, pc: PcProfile): number {
  // Only RTX cards (and FSR 2x elsewhere) can generate more than one extra frame here.
  return pc.dlss ? goalMultiplier[goal] : minMultiplier
}

function start(goal: Goal, pc: PcProfile, res: string, prefs: Preferences): Knobs {
  const roomy = pc.tier === 'high' || pc.tier === 'ultra'
  const base: Record<Goal, Pick<Knobs, 'console' | 'draw' | 'density' | 'blur'>> = {
    performance: { console: 'series-s', draw: '80%', density: '65%', blur: 'off' },
    balanced: { console: 'series-s', draw: '100%', density: '100%', blur: 'default' },
    quality: { console: 'series-x', draw: roomy ? '150%' : '125%', density: '100%', blur: 'default' },
  }
  const k: Knobs = { ...base[goal], res, shift: 0, fg: frameMultiplier(goal, pc) }
  if (pc.cpuLimited) {
    k.density = goal === 'quality' ? '85%' : goal === 'balanced' ? '75%' : '50%'
    if (goal === 'performance') k.draw = '70%'
  }
  if (pc.tier === 'entry') k.console = 'series-s'
  if (prefs.frames !== 'auto' && pc.dlss) k.fg = framesAnswer[prefs.frames]
  if (prefs.world === 'full') {
    k.density = '100%'
    if (parseInt(k.draw) < 100) k.draw = '100%'
  } else if (prefs.world === 'light') {
    k.density = '50%'
    k.draw = '70%'
  }
  if (prefs.effects !== 'auto') k.blur = prefs.effects === 'on' ? 'default' : 'off'
  return k
}

/** Sizes to try, biggest first. Going under 1080p saves no video memory, so the ladder stops there. */
function sizeLadder(first: string, sizes: readonly string[]): string[] {
  const ladder = [first]
  while (ladder.length < 4 && pixels(ladder[ladder.length - 1]) > 2_073_600) {
    const next = stepDown(ladder[ladder.length - 1], sizes)
    if (!next) break
    ladder.push(next)
  }
  return ladder
}

/**
 * Every setup worth trying, best first. Generated frames matter most, since the
 * game itself runs slowly: the multiplier is kept as long as possible and a size
 * (then, for Quality, the Series X profile) is given up first. The multiplier
 * never goes below 2x.
 */
function candidates(goal: Goal, pc: PcProfile, first: Knobs, sizes: readonly string[], keepResolution: boolean): Knobs[] {
  const resolutions = sizeLadder(first.res, sizes)
  const multipliers = [...new Set([first.fg, ...[6, 5, 4, 3, 2].filter(n => n < first.fg)])]
  const consoles: Knobs['console'][] = goal === 'quality' && pc.tier !== 'entry' ? [first.console, 'series-s'] : ['series-s']
  const out: Knobs[] = []
  // The player who keeps the resolution gives up generated frames first, down to 2x, then the size.
  const [outer, inner] = keepResolution ? [resolutions, multipliers] : [multipliers, resolutions]
  for (const a of outer) {
    for (const b of inner) {
      const [res, fg] = keepResolution ? [a as string, b as number] : [b as string, a as number]
      for (const console of consoles) {
        for (const shift of [0, 1]) out.push({ ...first, res, fg, console, shift })
      }
    }
  }
  return out
}

/** Whether a size is as wide as 21:9 or wider, which the game needs told about. */
function isUltrawide(size: string): boolean {
  const parsed = parseSize(size)
  return !!parsed && aspect(parsed) >= 2.2
}

/** Turn the knobs into the values the launcher and the game store. */
function render(k: Knobs, mode: string, pc: PcProfile, texture: string, current: Values, allowHeavy: boolean): { launch: Partial<LaunchOptions>, settings: Values } {
  const provider = pc.dlss ? 'dlss' : 'fsr'
  const settings: Values = {
    upscaler: provider,
    upscaler_mode: mode,
    frame_generator: provider,
    frame_generation: k.fg > 0 ? `${k.fg}x` : 'off',
    texture_detail: texture,
    draw_scale: k.draw,
    crowd_density: k.density,
    traffic_density: k.density,
    motion_blur: k.blur,
    depth_of_field: k.blur,
  }
  if (pc.nvidia) settings.reflex = 'on'
  // Experimental lighting models cost a lot of video memory; keep them only where there is room.
  if (!allowHeavy) {
    if (current.ray_reconstruction === 'on') settings.ray_reconstruction = 'off'
    if (current.neural_rendering === 'on') settings.neural_rendering = 'off'
  }
  const launch: Partial<LaunchOptions> = { console: k.console, resolution: k.res }
  if (pc.dlss && k.fg > 0) launch.useMfgUnlocker = true
  if (isUltrawide(k.res)) launch.ultrawide = true
  return { launch, settings }
}

/** The launcher's memory estimate counts no frame generation above 4x (0.75 GB). Each step beyond adds 0.15 GB. */
const gbAtFourTimes = 0.75
const extraGbPerStep = 0.15
/** Headroom a setup must keep to count as fitting. The launcher's own margin (0.55 GB) is stricter than what play shows. */
const marginGb = 0.25

/** Add what the launcher's estimate leaves out for 5x and 6x, then judge the result against this plan's margin. */
function judged(fit: ConfigFit, fg: number, margin = marginGb): ConfigFit {
  if (!fit.budget_gb) return fit
  const extra = fg > 4 ? Math.round((gbAtFourTimes + (fg - 4) * extraGbPerStep) * 100) / 100 : 0
  const estimated = Math.round((fit.estimated_gb + extra) * 100) / 100
  const verdict = estimated >= fit.budget_gb ? 'over' : estimated + margin >= fit.budget_gb ? 'tight' : 'fits'
  return {
    ...fit,
    estimated_gb: estimated,
    verdict,
    segments: extra ? [...fit.segments, { id: 'frame_generation', labelKey: 'Frame generation', gb: extra, kind: 'feature' }] : fit.segments,
  }
}

/** Textures are not in the memory estimate, so they take what is left: the more room, the more detail. */
function textureFor(goal: Goal, pc: PcProfile, fit: ConfigFit, memory: Preferences['memory'] = 'auto'): string {
  const room = fit.budget_gb ? fit.budget_gb - fit.estimated_gb : 0
  const needed = { performance: 0.9, balanced: 0.45, quality: 0.3 }[goal] * memoryTextureRoom[memory]
  let level = room >= needed ? 0 : room >= 0.15 ? 1 : 2
  if (pc.tier === 'entry') level = Math.max(level, pc.vramGb < 5.5 ? 2 : 1)
  return ['full', '1 level down', '2 levels down'][level]
}

const labels: Record<string, string> = {
  console: 'Console profile',
  ray_reconstruction: 'Ray Reconstruction',
  neural_rendering: 'Neural Rendering (DLSS 5)',
  resolution: 'Resolution',
  ultrawide: 'Ultrawide',
  upscaler: 'Upscaler',
  upscaler_mode: 'Upscaler mode',
  frame_generator: 'Frame generator',
  frame_generation: 'Frame generation',
  reflex: 'NVIDIA Reflex',
  texture_detail: 'Texture detail',
  draw_scale: 'Draw distance',
  crowd_density: 'Crowd density',
  traffic_density: 'Traffic density',
  motion_blur: 'Motion blur',
  depth_of_field: 'Depth of field',
  useMfgUnlocker: 'MFG Unlocker',
}

/** The size the player runs at now, spelled out: "default" means the console profile's own size. */
function currentOutput(config: Config): string {
  const { resolution, console: profile } = config.launch
  if (resolution !== 'default' && parseSize(resolution)) return resolution
  return profile === 'series-x' ? '3840x2160' : '1920x1080'
}

/** Build the best config for a goal. */
export function planFor(goal: Goal, pc: PcProfile, context: PlanContext): Plan {
  const { hw, config, current, pinned = [] } = context
  const sizes = context.resolutions?.length ? context.resolutions : fallbackSizes
  const prefs: Preferences = { ...autoPreferences, ...context.prefs }
  const screenSize = pc.display ? outputFor(pc.display, sizes) : currentOutput(config)
  const askedSize = sizeForAnswer(prefs.resolution, pc.display, sizes)
  const startSize = askedSize ?? screenSize
  const first = start(goal, pc, startSize, prefs)
  const budget = renderBudget(pc.power, goal) * sharpnessLoad[prefs.sharpness]
  const margin = memoryMargin[prefs.memory]
  // Asked for a size and not told otherwise: that size is what the player cares about.
  const keepResolution = prefs.keep === 'resolution' || (prefs.keep === 'auto' && !!askedSize)
  const allowHeavy = goal !== 'performance' && (pc.tier === 'high' || pc.tier === 'ultra')
  type Candidate = { launch: Partial<LaunchOptions>, settings: Values, fit: ConfigFit, knobs: Knobs }
  const evaluate = (knobs: Knobs, forcedMode?: string): Candidate => {
    const { launch, settings } = render(knobs, forcedMode ?? chooseMode(knobs.res, budget, knobs.shift), pc, 'full', current, allowHeavy)
    for (const key of pinned) delete settings[key]
    const fit = judged(
      evaluateConfigFit(hw, { ...config, launch: { ...config.launch, ...launch } }, { ...current, ...settings }),
      knobs.fg,
      margin,
    )
    return { launch, settings, fit, knobs }
  }
  let chosen: Candidate | undefined
  let tight: Candidate | undefined
  for (const knobs of candidates(goal, pc, first, sizes, keepResolution)) {
    const candidate = evaluate(knobs)
    if (candidate.fit.verdict === 'fits') { chosen = candidate; break }
    if (candidate.fit.verdict === 'tight' && !tight) tight = candidate
  }
  // Nothing fits: the lightest setup there is.
  const lightest = (): Candidate => {
    const ladder = sizeLadder(first.res, sizes)
    return evaluate({ ...first, res: ladder[ladder.length - 1], fg: minMultiplier, console: 'series-s', shift: 0 }, 'performance')
  }
  const last = chosen || tight ? undefined : lightest()
  const pick = chosen ?? tight ?? last!
  if (!pinned.includes('texture_detail')) pick.settings.texture_detail = textureFor(goal, pc, pick.fit, prefs.memory)
  const notes: Note[] = []
  if (!chosen && !tight) notes.push({ text: 'Your video memory is below what this goal needs. The lightest settings were chosen.' })
  else if (!chosen) notes.push({ text: 'This is the lightest setup that stays close to your video memory limit.' })
  const shown = (size: string) => size.replace('x', '×')
  if (askedSize && pick.knobs.res !== askedSize) {
    notes.push({ text: 'Your graphics card cannot carry {0} with these settings, so the picture is output at {1}.', params: [shown(askedSize), shown(pick.knobs.res)] })
  }
  if (askedSize && pc.display && pixels(askedSize) > pc.display.width * pc.display.height) {
    notes.push({ text: '{0} is larger than your screen: the picture is sharper but costs more.', params: [shown(askedSize)] })
  }
  if (keepResolution && pick.knobs.fg < first.fg) {
    notes.push({ text: 'To keep your resolution, frame generation was lowered to {0}x.', params: [pick.knobs.fg] })
  }
  if (pc.display) {
    const screen = `${pc.display.width}×${pc.display.height}`
    if (!askedSize && pick.knobs.res !== startSize) {
      notes.push({ text: 'Your graphics card cannot carry {0} comfortably, so the picture is output at {1}.', params: [screen, pick.knobs.res.replace('x', '×')] })
    }
    const hz = pc.display.hz
    // Frames past the refresh rate are not shown. The multiplier stays: the game itself runs slowly.
    if (hz && pick.knobs.fg > 0 && pick.knobs.fg * 30 > hz * 1.2) {
      notes.push({ text: 'Your screen runs at {0} Hz, so it shows at most {1} images per second. Frame generation stays on because the game itself runs slowly.', params: [hz, hz] })
    }
    if (isUltrawide(pick.knobs.res)) notes.push({ text: 'Your screen is ultrawide, so ultrawide support was turned on.' })
  }
  if (pc.cpuLimited && prefs.world === 'auto') notes.push({ text: 'Crowds and traffic were reduced to help your processor.' })
  if (!pc.dlss) notes.push({ text: 'Frame generation is limited to 2x on this graphics card.' })
  const lines: PlanLine[] = [
    ...Object.entries(pick.launch).flatMap(([key, value]) =>
      key in labels ? [{ key, label: labels[key], value: String(value), target: 'launch' as const }] : []),
    ...Object.entries(pick.settings).map(([key, value]) =>
      ({ key, label: labels[key] ?? key, value, target: 'setting' as const })),
  ]
  return { goal, launch: pick.launch, settings: pick.settings, fit: pick.fit, lines, notes }
}
