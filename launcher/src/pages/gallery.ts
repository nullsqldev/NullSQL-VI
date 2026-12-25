import './gallery.css'
import { confirmAction } from '../confirm'
import { setNotice } from '../feedback'
import { t } from '../i18n'
import { formatBytes, tx } from '../render'
import { state } from '../state'
import { esc } from '../ui'
import { icons } from '../controls'
import { mountThumbs, pruneThumbs, thumbAttributes } from '../thumbs'
import { type Page, views } from '../views'
import { convertFileSrc, invoke } from '@tauri-apps/api/core'

export interface Shot {
  name: string
  path: string
  bytes: number
  takenMs: number
}

interface GalleryList {
  folder: string
  shots: Shot[]
}

let shots: Shot[] | undefined
let loading = false
let request = 0
/** The shot shown full size, by its index in `shots`. */
let viewing: number | undefined
/** Selection mode: the names of the shots ticked for deletion. */
let selecting = false
let selected = new Set<string>()

function redraw(): void {
  if (state.tab === 'Gallery') views.renderPane()
}

/** Forget the list so the next visit reads the folder again (new screenshots from the last game). */
export function resetGallery(): void {
  shots = undefined
  viewing = undefined
  selecting = false
  selected = new Set()
}

async function refresh(): Promise<void> {
  const id = ++request
  loading = true
  try {
    const list = await invoke<GalleryList>('list_screenshots', { config: state.config })
    if (id !== request) return
    shots = list.shots
    void pruneThumbs(shots)
    const names = new Set(shots.map(shot => shot.name))
    selected = new Set([...selected].filter(name => names.has(name)))
    if (viewing !== undefined && viewing >= shots.length) viewing = shots.length ? shots.length - 1 : undefined
  } catch (error) {
    if (id !== request) return
    shots = []
    setNotice(error, true)
  } finally {
    if (id === request) {
      loading = false
      redraw()
    }
  }
}

function when(ms: number): string {
  return ms ? new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ''
}

function renderViewer(list: Shot[]): string {
  if (viewing === undefined || !list[viewing]) return ''
  const shot = list[viewing]
  return `<div class="gallery-viewer" role="dialog" aria-modal="true" aria-label="${tx('Screenshot')}">
    <button type="button" class="gallery-viewer-backdrop" data-action="gallery-close" aria-label="${tx('Close')}"></button>
    <figure class="gallery-viewer-body">
      <img src="${esc(convertFileSrc(shot.path))}" alt="${esc(shot.name)}">
      <figcaption>
        <span>${esc(when(shot.takenMs))} · ${esc(formatBytes(shot.bytes))} · ${tx('{0} of {1}', viewing + 1, list.length)}</span>
        <span class="gallery-viewer-actions">
          <button type="button" class="btn sm ghost" data-action="gallery-prev"${viewing === 0 ? ' disabled' : ''} aria-label="${tx('Previous')}">‹</button>
          <button type="button" class="btn sm ghost" data-action="gallery-next"${viewing === list.length - 1 ? ' disabled' : ''} aria-label="${tx('Next')}">›</button>
          <button type="button" class="btn sm ghost" data-action="gallery-open">${tx('Open')}</button>
          <button type="button" class="btn sm ghost danger" data-action="gallery-delete">${tx('Delete')}</button>
          <button type="button" class="btn sm primary" data-action="gallery-close">${tx('Close')}</button>
        </span>
      </figcaption>
    </figure>
  </div>`
}

function renderGallery(): string {
  if (shots === undefined) {
    if (!loading) void refresh()
    return `<p class="gallery-empty">${tx('Loading…')}</p>`
  }
  const list = shots
  const head = `<div class="gallery-head">
    <p>${tx('Press F12 in game to take a screenshot. They are saved at full resolution and listed here.')}</p>
    <div class="gallery-head-actions">
      ${selecting ? `
      <button type="button" class="btn sm ghost" data-action="gallery-select-all">${selected.size === list.length ? tx('Select none') : tx('Select all')}</button>
      <button type="button" class="btn sm danger" data-action="gallery-delete-selected"${selected.size ? '' : ' disabled'}>${icons.trash}<span>${tx('Delete ({0})', selected.size)}</span></button>
      <button type="button" class="btn sm primary" data-action="gallery-select">${tx('Done')}</button>` : `
      <button type="button" class="btn sm ghost" data-action="gallery-refresh"${loading ? ' disabled' : ''}>${tx('Refresh')}</button>
      <button type="button" class="btn sm ghost" data-action="gallery-folder">${tx('Open folder')}</button>
      ${list.length ? `<button type="button" class="btn sm" data-action="gallery-select">${tx('Select')}</button>` : ''}`}
    </div>
  </div>`
  if (!list.length) {
    return `<div class="gallery-page">${head}<p class="gallery-empty">${tx('No screenshots yet. Play, press F12, and they will appear here.')}</p></div>`
  }
  const grid = list.map((shot, index) => {
    const ticked = selected.has(shot.name)
    const open = selecting
      ? `data-action="gallery-tick-${index}" aria-pressed="${ticked}" aria-label="${esc(t('Select the screenshot from {0}', when(shot.takenMs)))}"`
      : `data-action="gallery-view-${index}" aria-label="${esc(t('Screenshot from {0}', when(shot.takenMs)))}"`
    return `<div class="gallery-tile${ticked ? ' is-selected' : ''}">
      <button type="button" class="gallery-shot" ${open}>
        <img ${thumbAttributes(shot)} alt="" decoding="async">
        <span>${esc(when(shot.takenMs))}</span>
      </button>
      ${selecting
        ? `<span class="gallery-check" aria-hidden="true">${ticked ? '✓' : ''}</span>`
        : `<button type="button" class="gallery-trash" data-action="gallery-remove-${index}" title="${tx('Delete')}" aria-label="${esc(t('Delete the screenshot from {0}', when(shot.takenMs)))}">${icons.trash}</button>`}
    </div>`
  }).join('')
  return `<div class="gallery-page">
    ${head}
    <p class="gallery-count">${tx('{0} screenshots', list.length)}</p>
    <div class="gallery-grid">${grid}</div>
    ${renderViewer(list)}
  </div>`
}

async function removeShot(index = viewing): Promise<void> {
  const shot = index !== undefined ? shots?.[index] : undefined
  if (!shot) return
  const body = `<p>${esc(t('Delete this screenshot? It cannot be recovered.'))}</p>`
  if (!await confirmAction(t('Delete screenshot'), body, t('Delete'))) return
  try {
    await invoke('delete_screenshot', { config: state.config, name: shot.name })
  } catch (error) {
    setNotice(error, true)
  }
  await refresh()
}

async function removeSelected(): Promise<void> {
  const names = [...selected]
  if (!names.length) return
  const body = `<p>${esc(t('Delete {0} screenshots? They cannot be recovered.', names.length))}</p>`
  if (!await confirmAction(t('Delete screenshots'), body, t('Delete'))) return
  let failed = 0
  for (const name of names) {
    try {
      await invoke('delete_screenshot', { config: state.config, name })
      selected.delete(name)
    } catch {
      failed++
    }
  }
  if (failed) setNotice(t('{0} screenshots could not be deleted.', failed), true)
  else setNotice(t('{0} screenshots deleted.', names.length))
  if (!selected.size) selecting = false
  await refresh()
}

function tick(index: number): void {
  const shot = shots?.[index]
  if (!shot) return
  if (selected.has(shot.name)) selected.delete(shot.name)
  else selected.add(shot.name)
  redraw()
}

function step(by: number): void {
  if (viewing === undefined || !shots) return
  viewing = Math.min(shots.length - 1, Math.max(0, viewing + by))
  redraw()
}

function close(): void {
  viewing = undefined
  redraw()
}

export function handleGalleryAction(action: string): boolean {
  if (!action.startsWith('gallery-')) return false
  if (action.startsWith('gallery-view-')) {
    const index = Number(action.slice('gallery-view-'.length))
    if (shots && Number.isInteger(index) && shots[index]) {
      viewing = index
      redraw()
    }
    return true
  }
  const numbered = /^gallery-(tick|remove)-(\d+)$/.exec(action)
  if (numbered) {
    if (numbered[1] === 'tick') tick(Number(numbered[2]))
    else void removeShot(Number(numbered[2]))
    return true
  }
  switch (action) {
    case 'gallery-select':
      selecting = !selecting
      selected = new Set()
      redraw()
      break
    case 'gallery-select-all':
      selected = shots && selected.size !== shots.length ? new Set(shots.map(shot => shot.name)) : new Set()
      redraw()
      break
    case 'gallery-delete-selected': void removeSelected(); break
    case 'gallery-refresh': void refresh(); break
    case 'gallery-folder':
      void invoke('open_screenshots_folder', { config: state.config }).catch(error => setNotice(error, true))
      break
    case 'gallery-open': {
      const shot = viewing !== undefined ? shots?.[viewing] : undefined
      if (shot) void invoke('open_screenshot', { config: state.config, name: shot.name }).catch(error => setNotice(error, true))
      break
    }
    case 'gallery-delete': void removeShot(); break
    case 'gallery-prev': step(-1); break
    case 'gallery-next': step(1); break
    case 'gallery-close': close(); break
    default: return false
  }
  return true
}

// The viewer answers the arrow keys and Escape while it is open.
document.addEventListener('keydown', event => {
  if (state.tab !== 'Gallery' || viewing === undefined || document.querySelector('dialog[open]')) return
  if (event.key === 'Escape') close()
  else if (event.key === 'Delete') void removeShot()
  else if (event.key === 'ArrowLeft') step(-1)
  else if (event.key === 'ArrowRight') step(1)
  else return
  event.preventDefault()
})

export const galleryPage: Page = { render: renderGallery, mounted: () => mountThumbs(document.querySelector('.gallery-grid')) }
