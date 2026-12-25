import './monitor.css'
import { t } from '../i18n'
import { formatBytes, tx } from '../render'
import { state } from '../state'
import { esc } from '../ui'
import { type Page } from '../views'
import { invoke } from '@tauri-apps/api/core'

export interface GpuSample {
  name?: string
  tempC?: number
  loadPct?: number
  memLoadPct?: number
  vramUsedBytes?: number
  vramTotalBytes?: number
  powerW?: number
  powerLimitW?: number
  coreMhz?: number
  memMhz?: number
  fanPct?: number
  limits: string[]
  driver?: string
}

export interface MonitorSample {
  atMs: number
  gpu?: GpuSample
  cpuPct?: number
  ramUsedBytes?: number
  ramTotalBytes?: number
  game?: { pid: number; cpuPct?: number; ramBytes?: number; threads?: number }
}

/** One point of history: what the graphs draw. */
export interface Point {
  temp?: number
  load?: number
  vramGb?: number
  power?: number
  cpu?: number
  ramGb?: number
  fps?: number
}

export type Level = 'ok' | 'warn' | 'danger' | 'info'
export interface Finding { level: Level; text: string; params?: (string | number)[] }

const HISTORY = 120
const GB = 2 ** 30
let history: Point[] = []
let last: MonitorSample | undefined
let peaks: Point = {}
let wasPlaying = false
let ticks = 0
let busy = false
let failed = false

function playing(): boolean {
  return !!state.process?.active && state.process.kind === 'play'
}

/** Shown frames per second: the game's own rate times what frame generation adds. */
function shownFps(): number | undefined {
  const fps = state.telemetry.fps
  return playing() && fps ? fps * (state.telemetry.fgMult ?? 1) : undefined
}

export function pointOf(sample: MonitorSample, fps?: number): Point {
  const gpu = sample.gpu
  return {
    temp: gpu?.tempC,
    load: gpu?.loadPct,
    vramGb: gpu?.vramUsedBytes !== undefined ? gpu.vramUsedBytes / GB : undefined,
    power: gpu?.powerW,
    cpu: sample.cpuPct,
    ramGb: sample.ramUsedBytes !== undefined ? sample.ramUsedBytes / GB : undefined,
    fps,
  }
}

/** What the readings say right now, worst first. Thresholds are deliberately plain. */
export function findings(sample: MonitorSample, gaming: boolean): Finding[] {
  const out: Finding[] = []
  const gpu = sample.gpu
  if (gpu?.tempC !== undefined) {
    if (gpu.tempC >= 88) out.push({ level: 'danger', text: 'The graphics card is very hot ({0} °C). Check its fans and the airflow in the case.', params: [gpu.tempC] })
    else if (gpu.tempC >= 83) out.push({ level: 'warn', text: 'The graphics card is hot ({0} °C). It may slow itself down to cool off.', params: [gpu.tempC] })
  }
  if (gpu?.limits.some(word => word.startsWith('temperature'))) out.push({ level: 'danger', text: 'The graphics card is slowing down because of its temperature.' })
  if (gpu?.vramUsedBytes && gpu.vramTotalBytes) {
    const share = gpu.vramUsedBytes / gpu.vramTotalBytes
    if (share >= 0.97) out.push({ level: 'danger', text: 'Video memory is full ({0}%). Expect stutters, and the game can crash: lower textures or the resolution.', params: [Math.round(share * 100)] })
    else if (share >= 0.9) out.push({ level: 'warn', text: 'Video memory is almost full ({0}%).', params: [Math.round(share * 100)] })
  }
  if (sample.ramUsedBytes && sample.ramTotalBytes && sample.ramUsedBytes / sample.ramTotalBytes >= 0.9) {
    out.push({ level: 'warn', text: 'System memory is almost full ({0}%). Close other programs.', params: [Math.round(sample.ramUsedBytes / sample.ramTotalBytes * 100)] })
  }
  if (gaming && gpu?.loadPct !== undefined) {
    if (gpu.loadPct >= 95) out.push({ level: 'info', text: 'The graphics card is fully used: it sets your frame rate. A lighter upscaler mode or lower resolution gives more FPS.' })
    else if (gpu.loadPct < 70 && (sample.cpuPct ?? 0) >= 60) out.push({ level: 'info', text: 'The graphics card waits on the processor ({0}% busy): fewer crowds and traffic, or closing other programs, gives more FPS than lower graphics.', params: [gpu.loadPct] })
  }
  if (gpu?.limits.includes('power limit') && gaming) out.push({ level: 'info', text: 'The graphics card runs at its power limit, which is normal under full load.' })
  const order: Level[] = ['danger', 'warn', 'info', 'ok']
  return out.sort((a, b) => order.indexOf(a.level) - order.indexOf(b.level))
}

async function tick(): Promise<void> {
  const gaming = playing()
  if (gaming && !wasPlaying) peaks = {}
  wasPlaying = gaming
  const visible = state.tab === 'Monitor' && !document.hidden
  // Every second on this page; every third second in the background while the game runs (peaks).
  ticks++
  if (busy || (!visible && !(gaming && ticks % 3 === 0))) return
  busy = true
  try {
    const sample = await invoke<MonitorSample>('monitor_sample')
    failed = false
    last = sample
    const point = pointOf(sample, shownFps())
    history = [...history.slice(1 - HISTORY), point]
    if (gaming) {
      for (const key of Object.keys(point) as (keyof Point)[]) {
        const value = point[key]
        if (value !== undefined) peaks[key] = Math.max(peaks[key] ?? value, value)
      }
    }
  } catch {
    failed = true
  } finally {
    busy = false
  }
  if (state.tab === 'Monitor') update()
}

setInterval(() => { void tick() }, 1000)

/** A small line graph of one series, scaled to its own top (or `top`). */
export function sparkline(values: (number | undefined)[], top?: number): string {
  const known = values.filter((v): v is number => v !== undefined)
  if (known.length < 2) return '<svg class="mon-spark" viewBox="0 0 120 32" aria-hidden="true"></svg>'
  const max = top ?? (Math.max(...known) * 1.1 || 1)
  const step = 120 / (HISTORY - 1)
  const start = HISTORY - values.length
  const points = values.map((v, i) => v === undefined ? '' : `${((start + i) * step).toFixed(1)},${(31 - Math.min(1, v / max) * 29).toFixed(1)}`).filter(Boolean)
  return `<svg class="mon-spark" viewBox="0 0 120 32" preserveAspectRatio="none" aria-hidden="true">
    <polyline points="${points.join(' ')}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
  </svg>`
}

function tone(value: number | undefined, warn: number, danger: number): string {
  if (value === undefined) return ''
  return value >= danger ? ' is-danger' : value >= warn ? ' is-warn' : ''
}

function tile(label: string, value: string, sub: string, series: (number | undefined)[], top: number | undefined, cls = ''): string {
  return `<div class="mon-tile${cls}">
    <span class="mon-label">${tx(label)}</span>
    <strong class="mon-value">${value}</strong>
    <span class="mon-sub">${sub}</span>
    ${sparkline(series, top)}
  </div>`
}

const num = (v: number | undefined, digits = 0) => v === undefined ? '—' : v.toFixed(digits)

function renderLive(): string {
  if (!last) return `<p class="mon-empty">${failed ? tx('The readings are not available on this PC.') : tx('Reading your hardware…')}</p>`
  const s = last
  const gpu = s.gpu
  const series = (key: keyof Point) => history.map(p => p[key])
  const vramTotal = gpu?.vramTotalBytes ? gpu.vramTotalBytes / GB : undefined
  const vramPct = gpu?.vramUsedBytes && gpu.vramTotalBytes ? gpu.vramUsedBytes / gpu.vramTotalBytes * 100 : undefined
  const ramTotal = s.ramTotalBytes ? s.ramTotalBytes / GB : undefined
  const ramPct = s.ramUsedBytes && s.ramTotalBytes ? s.ramUsedBytes / s.ramTotalBytes * 100 : undefined
  const fps = shownFps()
  const tiles = [
    tile('Frame rate', fps ? `${num(fps)}` : '—', fps ? esc(t('{0} FPS from the game · ×{1}', num(state.telemetry.fps ?? undefined), num(state.telemetry.fgMult ?? 1, 1))) : tx('Shown while the game runs'), series('fps'), undefined),
    tile('GPU temperature', gpu?.tempC !== undefined ? `${gpu.tempC} °C` : '—', gpu?.fanPct !== undefined ? esc(t('Fans {0}%', gpu.fanPct)) : '', series('temp'), 100, tone(gpu?.tempC, 83, 88)),
    tile('GPU load', gpu?.loadPct !== undefined ? `${gpu.loadPct}%` : '—', gpu?.coreMhz !== undefined ? esc(`${gpu.coreMhz} MHz`) : '', series('load'), 100),
    tile('Video memory', gpu?.vramUsedBytes !== undefined ? esc(formatBytes(gpu.vramUsedBytes)) : '—', vramTotal ? esc(t('of {0} · {1}%', formatBytes(gpu!.vramTotalBytes!), num(vramPct))) : '', series('vramGb'), vramTotal, tone(vramPct, 90, 97)),
    tile('GPU power', gpu?.powerW !== undefined ? `${num(gpu.powerW)} W` : '—', gpu?.powerLimitW ? esc(t('limit {0} W', num(gpu.powerLimitW))) : '', series('power'), gpu?.powerLimitW),
    tile('Processor', s.cpuPct !== undefined ? `${num(s.cpuPct)}%` : '—', s.game?.cpuPct !== undefined ? esc(t('game {0}%', num(s.game.cpuPct))) : '', series('cpu'), 100),
    tile('Memory', s.ramUsedBytes !== undefined ? esc(formatBytes(s.ramUsedBytes)) : '—', ramTotal ? esc(t('of {0} · {1}%', formatBytes(s.ramTotalBytes!), num(ramPct))) : '', series('ramGb'), ramTotal, tone(ramPct, 85, 92)),
  ].join('')
  const notes = findings(s, playing())
  const findingList = notes.length
    ? `<ul class="mon-findings">${notes.map(f => `<li class="is-${f.level}">${tx(f.text, ...(f.params ?? []))}</li>`).join('')}</ul>`
    : `<p class="mon-ok">${tx('Everything looks fine.')}</p>`
  const rows: [string, string][] = [
    ['Graphics card', gpu?.name ?? '—'],
    ['Driver', gpu?.driver ?? '—'],
    ['Core clock', gpu?.coreMhz !== undefined ? `${gpu.coreMhz} MHz` : '—'],
    ['Memory clock', gpu?.memMhz !== undefined ? `${gpu.memMhz} MHz` : '—'],
    ['Memory controller', gpu?.memLoadPct !== undefined ? `${gpu.memLoadPct}%` : '—'],
    ['Slowed by', gpu ? (gpu.limits.length ? gpu.limits.map(word => t(word)).join(', ') : t('nothing')) : '—'],
  ]
  const game = s.game
  const gameRows: [string, string][] = game ? [
    ['Processor', game.cpuPct !== undefined ? `${num(game.cpuPct, 1)}%` : '—'],
    ['Memory', game.ramBytes !== undefined ? formatBytes(game.ramBytes) : '—'],
    ['Threads', game.threads !== undefined ? String(game.threads) : '—'],
  ] : []
  const peakRows: [string, string][] = [
    ['GPU temperature', peaks.temp !== undefined ? `${num(peaks.temp)} °C` : '—'],
    ['Video memory', peaks.vramGb !== undefined ? `${num(peaks.vramGb, 2)} GB` : '—'],
    ['GPU power', peaks.power !== undefined ? `${num(peaks.power)} W` : '—'],
    ['Processor', peaks.cpu !== undefined ? `${num(peaks.cpu)}%` : '—'],
    ['Frame rate', peaks.fps !== undefined ? `${num(peaks.fps)}` : '—'],
  ]
  const table = (title: string, list: [string, string][], empty = '') => `<section class="mon-card">
      <h3>${tx(title)}</h3>
      ${list.length ? `<dl>${list.map(([k, v]) => `<dt>${tx(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : `<p class="mon-empty">${tx(empty)}</p>`}
    </section>`
  return `<div class="mon-tiles">${tiles}</div>
    <section class="mon-card mon-diagnosis">
      <h3>${tx('Right now')}</h3>
      ${findingList}
    </section>
    <div class="mon-cards">
      ${table('Graphics card', rows)}
      ${table('The game', gameRows, 'The game is not running.')}
      ${table('Highest this session', peakRows)}
    </div>`
}

function update(): void {
  const live = document.getElementById('monitor-live')
  if (live) live.innerHTML = renderLive()
}

function renderMonitor(): string {
  if (!last && !busy) void tick()
  return `<div class="mon-page">
    <p class="mon-intro">${tx('Live readings of your PC, every second. Keep this page open beside the game, or check the highest values after playing.')}</p>
    <div id="monitor-live" aria-live="off">${renderLive()}</div>
  </div>`
}

export const monitorPage: Page = { render: renderMonitor }
