import './perf.css'
import { confirmAction } from '../confirm'
import { t } from '../i18n'
import { settingValue, tx } from '../render'
import { clearSessions, compareSessions, readSessions } from '../sessions'
import { state } from '../state'
import { esc } from '../ui'
import { type Page, views } from '../views'

/** The settings that decide a session's speed, as one readable line. */
export function sessionSignature(): string {
  const v = (key: string) => settingValue(key)
  const parts = [
    `${v('upscaler')} ${v('upscaler_mode')}`,
    `FG ${v('frame_generation')} ${v('frame_generator')}`,
    `${t('Textures')} ${v('texture_detail')}`,
    `${t('Distance')} ${v('draw_scale')}`,
  ]
  return parts.join(' · ')
}

function minutes(seconds: number): string {
  return t('{0} min', String(Math.max(1, Math.round(seconds / 60))))
}

function renderPerf(): string {
  const rows = compareSessions(readSessions())
  const best = rows.length > 1 ? rows[0].label : ''
  const table = rows.length
    ? `<table class="perf-table">
        <thead><tr>
          <th>${tx('Settings')}</th><th>${tx('Sessions')}</th><th>${tx('Average FPS with FG')}</th>
          <th>${tx('1% low FPS')}</th><th>${tx('Frame generation')}</th><th>${tx('Average game FPS')}</th><th>${tx('Worst frame')}</th>
        </tr></thead>
        <tbody>${rows.map(row => `<tr${row.label === best ? ' class="is-best"' : ''}>
          <td><span class="perf-name">${esc(row.label)}</span>
            <span class="perf-sub">${esc(row.summary)} · ${esc(minutes(row.seconds))}</span></td>
          <td>${row.runs}</td>
          <td class="perf-num">${row.shownFps.toFixed(1)}</td>
          <td>${row.lowFps.toFixed(1)}</td>
          <td>${row.fgMult > 1 ? `×${row.fgMult}${row.fgGen && row.fgGen !== 'default' ? ` ${esc(row.fgGen.toUpperCase())}` : ''}` : tx('Off')}</td>
          <td>${row.exact ? '' : '≈ '}${row.gameFps.toFixed(1)}</td>
          <td>${row.worstMs.toFixed(0)} ms</td>
        </tr>`).join('')}</tbody>
      </table>`
    : `<p class="perf-empty">${tx('Play for a few minutes: each session is measured and listed here, grouped by the settings you used.')}</p>`
  return `
    <div class="play-stack">
      <section class="quick-card" aria-label="${tx('Performance comparison')}">
        <div class="section-head">
          <h2 class="section-title">${tx('Performance comparison')}</h2>
        </div>
        ${table}
        ${rows.length ? `<div class="perf-actions">
          <button type="button" class="btn sm ghost" data-action="perf-clear">${tx('Clear history')}</button>
        </div>` : ''}
      </section>
    </div>`
}

async function clearHistory(): Promise<void> {
  if (!await confirmAction(t('Clear history'), `<p>${esc(t('Clear the performance history?'))}</p>`, t('Clear history'))) return
  clearSessions()
  if (state.tab === 'Perf') views.renderPane()
}

export function handlePerfAction(action: string): boolean {
  if (action !== 'perf-clear') return false
  void clearHistory()
  return true
}

export const perfPage: Page = { render: renderPerf }
