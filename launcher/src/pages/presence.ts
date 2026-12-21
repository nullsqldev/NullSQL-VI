import './presence.css'
import { setNotice } from '../feedback'
import { t } from '../i18n'
import { tx } from '../render'
import { state } from '../state'
import { esc } from '../ui'
import { type Page, views } from '../views'
import { invoke } from '@tauri-apps/api/core'

/** NullSQL: Discord Rich Presence for Grand Theft Auto VI. */
export interface PresenceSettings {
  enabled: boolean
  details: string
  state: string
  largeImage: string
  smallImage: string
  showTime: boolean
  inLauncher: boolean
  showButton: boolean
  appId: string
  auto: boolean
  autoPostcard: boolean
  autoCharacter: boolean
  showWanted: boolean
  showSpeed: boolean
  kmh: boolean
}

interface PresenceStatus {
  connected: boolean
  user?: string | null
  playing: boolean
  showing?: 'game' | 'launcher' | null
  error?: string | null
  /** VISE beside the runner. */
  vise: 'missing' | 'no-script' | 'waiting' | 'live' | ''
  /** First line from the game, while the status follows it. */
  live?: string | null
  /** What Discord shows now. */
  activity?: {
    details?: string
    state?: string
    assets?: { large_image?: string, small_image?: string }
  } | null
}

interface PresenceView {
  settings: PresenceSettings
  status: PresenceStatus
}

/** Pictures of the "Grand Theft Auto VI" Discord application (GTA-VI-Rich-Presence by michaelpopi1). */
const APP_ID = '1581823566062686361'
const ASSETS: Record<string, string> = {
  gtavi_1: '1581828912412098674',
  gtavi_2: '1581828912185483305',
  gtavi_3: '1581828924042641559',
  gtavi_4: '1582199926215938218',
  region_vice_city: '1582199930653511890',
  region_leonida_keys: '1582199931563675918',
  region_grassrivers: '1582199927268843690',
  region_port_gellhorn: '1582199929240293438',
  region_ambrosia: '1582199929902993573',
  region_mount_kalaga: '1582199932734013570',
  runner_vodka: '1582579150856912946',
  jason: '1581833788978372788',
  lucia: '1581833785069146283',
  together: '1581832660035178772',
}
const LARGE: [string, string][] = [
  ['gtavi_1', 'Full logo'], ['gtavi_2', 'VI logo'], ['gtavi_3', 'Cover art'], ['gtavi_4', 'Mono VI'],
  ['region_vice_city', 'Vice City'], ['region_leonida_keys', 'Leonida Keys'], ['region_grassrivers', 'Grassrivers'],
  ['region_port_gellhorn', 'Port Gellhorn'], ['region_ambrosia', 'Ambrosia'], ['region_mount_kalaga', 'Mount Kalaga'],
]
const SMALL: [string, string][] = [
  ['', 'None'], ['runner_vodka', 'VODKA'], ['jason', 'Jason'], ['lucia', 'Lucia'], ['together', 'Jason & Lucia'],
]

let view: PresenceView | undefined
let loading = false
let timer: number | undefined
let saveTimer: number | undefined
let pending: PresenceSettings | undefined

/** A picture of the application, as Discord serves it (only for the default application). */
export function assetUrl(key: string, appId = APP_ID): string | undefined {
  const id = ASSETS[key]
  return id && appId === APP_ID ? `https://cdn.discordapp.com/app-assets/${APP_ID}/${id}.png?size=160` : undefined
}

function redraw(): void {
  if (state.tab === 'Presence') views.renderPane()
}

async function refresh(): Promise<void> {
  if (loading) return
  loading = true
  try {
    const next = await invoke<PresenceView>('presence_get')
    const changed = JSON.stringify(next.status) !== JSON.stringify(view?.status) || !view
    view = pending ? { ...next, settings: pending } : next
    if (changed) redraw()
  } catch (error) {
    setNotice(error, true)
  } finally {
    loading = false
  }
}

function poll(): void {
  if (timer !== undefined) return
  timer = window.setInterval(() => {
    if (state.tab !== 'Presence') {
      window.clearInterval(timer)
      timer = undefined
      return
    }
    void refresh()
  }, 3000)
}

async function save(settings: PresenceSettings, now = false): Promise<void> {
  pending = settings
  if (view) view = { ...view, settings }
  window.clearTimeout(saveTimer)
  const run = async () => {
    try {
      const next = await invoke<PresenceView>('presence_set', { settings: pending })
      pending = undefined
      view = next
      // A text being typed keeps its caret: only a switch or a picture redraws.
      if (now) redraw()
    } catch (error) {
      setNotice(error, true)
    }
  }
  if (now) await run()
  else saveTimer = window.setTimeout(() => void run(), 600)
}

function statusLine(status: PresenceStatus, settings: PresenceSettings): { text: string, level: string } {
  if (!settings.enabled) return { text: t('Off'), level: 'off' }
  if (status.error && !status.connected) {
    return status.error === 'Discord is not running'
      ? { text: t('Discord is not open. Start Discord and it connects by itself.'), level: 'warn' }
      : { text: t('Discord: {0}', status.error), level: 'warn' }
  }
  const who = status.user ? t('Connected as {0}', status.user) : t('Connected to Discord')
  if (status.showing === 'game') return { text: `${who} · ${t('Showing: playing Grand Theft Auto VI')}`, level: 'ok' }
  if (status.showing === 'launcher') return { text: `${who} · ${t('Showing: in the launcher')}`, level: 'ok' }
  if (status.connected) return { text: who, level: 'ok' }
  return { text: t('Waiting for the game. The status appears on Discord as soon as you play.'), level: 'idle' }
}

function picture(key: string, appId: string, cls: string): string {
  const url = assetUrl(key, appId)
  return url ? `<img class="${cls}" src="${url}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : `<span class="${cls} rp-blank"></span>`
}

function preview(s: PresenceSettings, status: PresenceStatus): string {
  const launcher = !status.playing && s.inLauncher
  // While the game is followed, show exactly what Discord has.
  const live = status.live && status.activity ? status.activity : undefined
  const details = live?.details ?? (launcher ? t('In the launcher') : s.details)
  const second = live ? live.state ?? '' : launcher ? t('Getting ready to play') : s.state
  const large = live?.assets?.large_image ?? s.largeImage
  const small = live ? live.assets?.small_image ?? '' : s.smallImage
  return `<div class="rp-card${live ? ' is-live' : ''}" aria-label="${esc(t('Preview'))}">
    <div class="rp-card-head">${tx('Playing a game')}${live ? ` <span class="rp-live">${tx('Live')}</span>` : ''}</div>
    <div class="rp-card-body">
      <div class="rp-art">
        ${picture(large, s.appId, 'rp-large')}
        ${small ? picture(small, s.appId, 'rp-small') : ''}
      </div>
      <div class="rp-lines">
        <strong>Grand Theft Auto VI</strong>
        <span>${esc(details)}</span>
        <span>${esc(second)}</span>
        ${s.showTime ? `<span class="rp-time">${tx('{0} elapsed', '12:34')}</span>` : ''}
      </div>
    </div>
    ${s.showButton ? `<div class="rp-button">${tx('Get VODKA NullSQL')}</div>` : ''}
  </div>`
}

function viseLine(status: PresenceStatus, s: PresenceSettings): string {
  const [level, text] = !s.auto
    ? ['off', t('Off: the status uses your own text and pictures.')]
    : status.vise === 'live'
      ? ['ok', t('VISE is running: the status follows the game.')]
      : status.vise === 'waiting'
        ? ['idle', t('VISE and the script are installed. The status follows the game once you are in it.')]
        : status.vise === 'no-script'
          ? ['warn', t('VISE is installed but not the Rich Presence script (scripts\\discord_rpc.luau).')]
          : ['warn', t('VISE is not installed next to vodka.exe: the status uses your own text until it is.')]
  return `<p class="rp-status is-${level}"><span class="rp-dot" aria-hidden="true"></span>${esc(text)}</p>`
}

function toggle(key: keyof PresenceSettings, label: string, help: string, s: PresenceSettings): string {
  return `<label class="rp-row">
    <span class="rp-row-text"><span class="rp-label">${tx(label)}</span><span class="rp-help">${tx(help)}</span></span>
    <span class="switch"><input type="checkbox" role="switch" data-rp-switch="${key}"${s[key] ? ' checked' : ''}>
      <span class="switch-track" aria-hidden="true"></span></span>
  </label>`
}

function choices(key: 'largeImage' | 'smallImage', list: [string, string][], s: PresenceSettings): string {
  return `<div class="rp-pics" role="radiogroup">${list.map(([value, label]) => {
    const on = s[key] === value
    return `<button type="button" class="rp-pic${on ? ' is-on' : ''}" role="radio" aria-checked="${on}" data-rp-pick="${key}" data-value="${esc(value)}" title="${esc(tx(label))}">
      ${value ? picture(value, s.appId, 'rp-thumb') : '<span class="rp-thumb rp-none">—</span>'}
      <span>${tx(label)}</span>
    </button>`
  }).join('')}</div>`
}

function renderPresence(): string {
  if (!view) {
    void refresh()
    return `<div class="rp-page"><p class="rp-muted">${tx('Loading…')}</p></div>`
  }
  poll()
  const s = view.settings
  const line = statusLine(view.status, s)
  return `<div class="rp-page">
    <div class="rp-top">
      <div class="rp-intro">
        <p>${tx('Shows Grand Theft Auto VI on your Discord profile while you play, with your time played. Works with Discord, Vesktop and Equibop (Rich Presence on).')}</p>
        <p class="rp-status is-${line.level}"><span class="rp-dot" aria-hidden="true"></span>${esc(line.text)}</p>
      </div>
      ${preview(s, view.status)}
    </div>

    <section class="rp-section">
      ${toggle('enabled', 'Rich Presence', 'Show the game on Discord.', s)}
    </section>

    <section class="rp-section${s.enabled ? '' : ' is-off'}">
      ${toggle('auto', 'Follow the game (VISE)', 'Shows where you are, your vehicle, Jason or Lucia, missions and wanted stars, by itself.', s)}
      ${viseLine(view.status, s)}
      <div class="rp-sub${s.auto ? '' : ' is-off'}">
        ${toggle('autoPostcard', 'Region postcard', 'The big picture shows the region you are in.', s)}
        ${toggle('autoCharacter', 'Character', 'The badge and the text show Jason, Lucia or both.', s)}
        ${toggle('showWanted', 'Wanted stars', 'Show your wanted level as stars.', s)}
        ${toggle('showSpeed', 'Speed', 'Show your speed while driving.', s)}
        ${toggle('kmh', 'Speed in km/h', 'Off: in mph.', s)}
      </div>
    </section>

    <section class="rp-section${s.enabled ? '' : ' is-off'}">
      <h3>${s.auto ? tx('Text when the game is not followed') : tx('Text')}</h3>
      <label class="rp-field"><span>${tx('First line')}</span>
        <input class="input" type="text" maxlength="128" id="rp-details" data-rp-text="details" value="${esc(s.details)}"></label>
      <label class="rp-field"><span>${tx('Second line')}</span>
        <input class="input" type="text" maxlength="128" id="rp-state" data-rp-text="state" value="${esc(s.state)}"></label>
      <div class="rp-presets">
        <span>${tx('Ideas:')}</span>
        ${['Exploring Leonida', 'Cruising Vice City', 'On a mission', 'Causing chaos', 'Free roam'].map(text =>
          `<button type="button" class="btn sm ghost" data-rp-idea="${esc(text)}">${esc(tx(text))}</button>`).join('')}
      </div>
    </section>

    <section class="rp-section${s.enabled ? '' : ' is-off'}">
      <h3>${tx('Big picture')}</h3>
      ${choices('largeImage', LARGE, s)}
      <h3>${tx('Small badge')}</h3>
      ${choices('smallImage', SMALL, s)}
    </section>

    <section class="rp-section${s.enabled ? '' : ' is-off'}">
      ${toggle('showTime', 'Time played', 'Show how long you have been playing.', s)}
      ${toggle('inLauncher', 'Show the launcher too', 'Show "In the launcher" while the launcher is open and the game is not.', s)}
      ${toggle('showButton', 'Download button', 'Add a "Get VODKA NullSQL" button that links to our releases.', s)}
    </section>


  </div>`
}

function mountPresence(): void {
  const pane = document.querySelector<HTMLElement>('#pane')
  if (!pane || !view) return
  const current = (): PresenceSettings => ({ ...(pending ?? view!.settings) })
  for (const input of pane.querySelectorAll<HTMLInputElement>('[data-rp-switch]')) {
    input.addEventListener('change', () => {
      const key = input.dataset.rpSwitch as keyof PresenceSettings
      void save({ ...current(), [key]: input.checked }, true)
    })
  }
  for (const input of pane.querySelectorAll<HTMLInputElement>('[data-rp-text]')) {
    input.addEventListener('input', () => {
      const key = input.dataset.rpText as keyof PresenceSettings
      const next = { ...current(), [key]: key === 'appId' && !input.value.trim() ? APP_ID : input.value }
      void save(next)
      const card = pane.querySelector('.rp-card')
      if (card && view) card.outerHTML = preview(next, view.status)
    })
  }
  for (const button of pane.querySelectorAll<HTMLButtonElement>('[data-rp-pick]')) {
    button.addEventListener('click', () => {
      const key = button.dataset.rpPick as 'largeImage' | 'smallImage'
      void save({ ...current(), [key]: button.dataset.value ?? '' }, true)
    })
  }
  for (const button of pane.querySelectorAll<HTMLButtonElement>('[data-rp-idea]')) {
    button.addEventListener('click', () => void save({ ...current(), details: button.dataset.rpIdea ?? '' }, true))
  }
}

export const presencePage: Page = { render: renderPresence, mounted: mountPresence, restoreFocus: true }
