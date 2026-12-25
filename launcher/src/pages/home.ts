import './home.css'
import { invoke } from '@tauri-apps/api/core'
import { getLanguage, t } from '../i18n'
import { mountLightField, setLightLevel } from '../light-field'
import { el, tx } from '../render'
import { compareSessions, readSessions } from '../sessions'
import { state } from '../state'
import { mountThumbs, thumbAttributes } from '../thumbs'
import type { Tab } from '../types'
import { esc } from '../ui'
import { currentFit } from '../vram-fit'
import type { Page } from '../views'
import { renderFirstRunSetup, updateFirstRunActions } from './first-run'
import type { Shot } from './gallery'

const SHOTS = 3
let playtime: number | null = null
let shots: Shot[] = []
let request = 0

const decimal = (value: number) => value.toLocaleString(getLanguage(), { maximumFractionDigits: 1 })

/** One figure and the page that explains it. */
function readout(tab: Tab, value: string, unit: string, label: string): string {
  return `<button type="button" class="readout" data-tab="${tab}">
    <span class="readout-value">${esc(value)}${unit ? `<small>${esc(unit)}</small>` : ''}</span>
    <span class="readout-label">${tx(label)}</span>
  </button>`
}

function renderReadouts(): string {
  const items: string[] = []
  if (playtime && playtime >= 60) {
    items.push(playtime >= 3600
      ? readout('Saves', decimal(Math.floor(playtime / 3600)), 'h', 'Time played')
      : readout('Saves', String(Math.floor(playtime / 60)), 'min', 'Time played'))
  }
  const sessions = readSessions()
  const latest = sessions.length ? sessions.reduce((a, b) => b.endedAt > a.endedAt ? b : a) : undefined
  const fps = latest && (compareSessions([latest])[0]?.shownFps ?? latest.shownFps ?? latest.avgFps)
  if (fps) items.push(readout('Perf', String(Math.round(fps)), 'FPS', 'Last session'))
  const fit = currentFit()
  if (fit.budget_gb) items.push(readout('Settings', decimal(fit.estimated_gb), t('of {0} GB', decimal(fit.budget_gb)), 'Video memory planned'))
  return items.join('')
}

function renderShots(): string {
  if (!shots.length) return ''
  return shots.map(shot => `<button type="button" class="home-shot" data-tab="Gallery" aria-label="${tx('Gallery')}">
    <img ${thumbAttributes(shot)} alt="" decoding="async">
  </button>`).join('')
}

function drawReadouts(): void {
  const host = el('home-readouts')
  if (!host) return
  const html = renderReadouts()
  // Keep keyboard focus unless a figure really changed.
  if (host.dataset.html === html) return
  host.dataset.html = html
  host.innerHTML = html
}

async function refresh(): Promise<void> {
  const id = ++request
  const [seconds, list] = await Promise.all([
    invoke<number | null>('playtime_seconds').catch(() => null),
    invoke<{ shots: Shot[] }>('list_screenshots', { config: state.config }).catch(() => undefined),
  ])
  if (id !== request) return
  playtime = seconds
  shots = list?.shots.slice(0, SHOTS) ?? []
  drawReadouts()
  const strip = el('home-shots')
  if (!strip) return
  const html = renderShots()
  if (strip.dataset.html === html) return
  strip.dataset.html = html
  strip.innerHTML = html
  mountThumbs(strip)
}

function renderHome(): string {
  return `<section class="home" aria-label="${tx('Home page')}">
    <canvas class="home-field" id="home-field" aria-hidden="true"></canvas>
    <div class="home-readouts" id="home-readouts">${renderReadouts()}</div>
    <div class="home-shots" id="home-shots">${renderShots()}</div>
  </section>`
}

function update(): void {
  if (state.firstRunPending) return updateFirstRunActions()
  drawReadouts()
  const preparing = state.process?.active && state.process.kind === 'shaders'
  const done = state.process?.done ?? state.shaderStats.done
  const total = state.process?.total ?? state.shaderStats.total
  setLightLevel(preparing ? (done != null && total ? done / total : 0) : null)
}

/** The home screen, or the guided setup until the folders are chosen. */
export const playPage: Page = {
  render: () => state.firstRunPending ? renderFirstRunSetup() : renderHome(),
  restoreFocus: true,
  mounted() {
    if (state.firstRunPending) return
    mountLightField(el<HTMLCanvasElement>('home-field'))
    mountThumbs(el('home-shots'))
    void refresh()
  },
  update,
}
