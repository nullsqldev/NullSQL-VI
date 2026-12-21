import './repair.css'
import { confirmAction } from '../confirm'
import { setNotice } from '../feedback'
import { applyPreset } from '../graphics-presets'
import { t } from '../i18n'
import { refreshSettings } from '../persistence'
import { tx } from '../render'
import { state } from '../state'
import type { Tab } from '../types'
import { esc } from '../ui'
import { type Page, views } from '../views'
import { invoke } from '@tauri-apps/api/core'

export type Severity = 'blocking' | 'warning' | 'info'

export interface RepairFix {
  action: string
  label: string
  admin: boolean
  reboot: boolean
}

export interface RepairFinding {
  id: string
  severity: Severity
  title: string
  detail: string
  subject?: string | null
  count: number
  sample: string
  source: string
  fixes: RepairFix[]
}

interface RepairReport {
  findings: RepairFinding[]
  sources: [string, number][]
  sessionFound: boolean
  sessionStarted?: string | null
}

/** What the page asks the shell to do for repairs that live elsewhere. */
export interface RepairHost {
  run(action: string): Promise<void>
  go(tab: Tab): void
}

let report: RepairReport | undefined
let loading = false
let request = 0
let busy: string | undefined
let showInfo = false
/** Repairs done since the last scan, by `finding:fix` key, with their result. */
let done: Record<string, string> = {}

/** NullSQL: findings repaired here stay hidden until a new game session starts after the repair. */
const FIXED_KEY = 'nullsql.repair.fixed'

function findingKey(finding: RepairFinding): string {
  return `${finding.id}|${finding.subject ?? ''}`
}

function readFixed(): Record<string, string> {
  try {
    const value = JSON.parse(localStorage.getItem(FIXED_KEY) ?? '{}')
    return value && typeof value === 'object' ? value as Record<string, string> : {}
  } catch {
    return {}
  }
}

function writeFixed(fixed: Record<string, string>): void {
  try { localStorage.setItem(FIXED_KEY, JSON.stringify(fixed)) } catch { /* storage full or off */ }
}

/** Whether a repair done at `fixedAt` still covers the session that produced the finding. */
export function stillFixed(fixedAt: string | undefined, sessionStarted: string | null | undefined): boolean {
  if (!fixedAt) return false
  if (!sessionStarted) return true
  const fixed = Date.parse(fixedAt)
  const started = Date.parse(sessionStarted)
  return Number.isNaN(started) || Number.isNaN(fixed) || fixed >= started
}

function isHidden(finding: RepairFinding): boolean {
  return stillFixed(readFixed()[findingKey(finding)], report?.sessionStarted)
}

function markFixed(finding: RepairFinding): void {
  const fixed = readFixed()
  fixed[findingKey(finding)] = new Date().toISOString()
  // Forget repairs older than the session in the log: a new session found them again or not at all.
  for (const [key, at] of Object.entries(fixed)) {
    if (!stillFixed(at, report?.sessionStarted)) delete fixed[key]
  }
  writeFixed(fixed)
}

/** A repair that changed something here; one that only opens a page or a link does not hide the finding. */
function repaired(fix: RepairFix): boolean {
  return isQuick(fix) || fix.action.startsWith('pc:')
}

function redraw(): void {
  if (state.tab === 'Repair') views.renderPane()
}

/** Scan again on the next visit: a game may have run since. */
export function resetRepair(): void {
  report = undefined
}

async function scan(): Promise<void> {
  const id = ++request
  loading = true
  redraw()
  try {
    const next = await invoke<RepairReport>('repair_scan', { dataDir: state.config.paths.dataDir })
    if (id !== request) return
    report = next
    done = {}
  } catch (error) {
    if (id === request) setNotice(error, true)
  } finally {
    if (id === request) {
      loading = false
      redraw()
    }
  }
}

/** Repairs that change only the launcher's own settings or files: safe to run together. */
export function isQuick(fix: RepairFix): boolean {
  return !fix.admin && (fix.action.startsWith('setting:') || fix.action.startsWith('launch:') || fix.action === 'settings-clean' || fix.action === 'pc:shaders')
}

/** `setting:key=value` and `launch:key=value` into their parts; values of launch keys are booleans. */
export function parseChange(action: string): { kind: 'setting' | 'launch', key: string, value: string | boolean } | undefined {
  const match = /^(setting|launch):([A-Za-z_]+)=(.+)$/.exec(action)
  if (!match) return undefined
  const kind = match[1] as 'setting' | 'launch'
  const raw = match[3]
  return { kind, key: match[2], value: kind === 'launch' && (raw === 'true' || raw === 'false') ? raw === 'true' : raw }
}

async function runFix(fix: RepairFix, host: RepairHost): Promise<string | undefined> {
  const change = parseChange(fix.action)
  if (change?.kind === 'setting') {
    applyPreset({ launch: {}, settings: { [change.key]: String(change.value) } }, t('Repair'))
    return t('Done')
  }
  if (change?.kind === 'launch') {
    applyPreset({ launch: { [change.key]: change.value }, settings: {} }, t('Repair'))
    return t('Done')
  }
  if (fix.action.startsWith('pc:')) {
    if (fix.admin && !await confirmAction(t('Administrator approval'), `<p>${tx('Windows will ask for administrator approval to apply this repair.')}${fix.reboot ? ' ' + tx('Restart Windows afterwards to apply it.') : ''}</p>`, t('Continue'))) return undefined
    return await invoke<string>('pc_fix', { config: state.config, id: fix.action.slice(3) })
  }
  switch (fix.action) {
    case 'settings-clean': {
      const message = await invoke<string>('repair_clean_settings', { dataDir: state.config.paths.dataDir })
      await refreshSettings(false)
      return message
    }
    case 'update': await host.run('check-update'); return undefined
    case 'report': await host.run('copy-diagnostics'); return undefined
    case 'shaders': await host.run('prepare-play'); return undefined
    case 'driver': await invoke('open_link', { name: 'nvidia-driver' }); return undefined
    case 'runtimes': host.go('System'); return undefined
    case 'mods': host.go('Mods'); return undefined
    case 'verify': host.go('Settings'); return undefined
  }
  return undefined
}

async function apply(findingIndex: number, fixIndex: number, host: RepairHost): Promise<void> {
  const finding = report?.findings[findingIndex]
  const fix = finding?.fixes[fixIndex]
  if (!finding || !fix || busy) return
  const key = `${findingIndex}:${fixIndex}`
  busy = key
  redraw()
  try {
    const result = await runFix(fix, host)
    if (result !== undefined) {
      done[key] = result
      if (repaired(fix)) markFixed(finding)
    }
  } catch (error) {
    done[key] = String(error)
    setNotice(error, true)
  } finally {
    busy = undefined
    redraw()
  }
}

async function applyQuick(): Promise<void> {
  if (!report || busy) return
  const seen = new Set<string>()
  const list: [number, number][] = []
  report.findings.forEach((finding, i) => finding.fixes.forEach((fix, j) => {
    if (finding.severity !== 'info' && isQuick(fix) && !seen.has(fix.action) && !done[`${i}:${j}`] && !isHidden(finding)) {
      seen.add(fix.action)
      list.push([i, j])
    }
  }))
  if (!list.length) return
  const names = list.map(([i, j]) => `<li>${tx(report!.findings[i].fixes[j].label)}</li>`).join('')
  if (!await confirmAction(t('Repair everything simple'), `<p>${tx('These repairs will run:')}</p><ul>${names}</ul>`, t('Repair'))) return
  busy = 'all'
  redraw()
  for (const [i, j] of list) {
    const fix = report.findings[i].fixes[j]
    try {
      done[`${i}:${j}`] = await runFix(fix, { run: async () => undefined, go: () => undefined }) ?? t('Done')
      markFixed(report.findings[i])
    } catch (error) {
      done[`${i}:${j}`] = String(error)
    }
  }
  busy = undefined
  setNotice(t('{0} repair(s) applied.', list.length))
  redraw()
}

const severityText: Record<Severity, string> = {
  blocking: 'Blocks the game',
  warning: 'Should be fixed',
  info: 'For information',
}

function renderFinding(finding: RepairFinding, index: number): string {
  const fixes = finding.fixes.map((fix, j) => {
    const key = `${index}:${j}`
    const result = done[key]
    const label = `${tx(fix.label)}${fix.admin ? ` <span class="rep-tag">${tx('admin')}</span>` : ''}`
    return `<button type="button" class="btn sm${j === 0 && finding.severity !== 'info' ? ' primary' : ''}" data-action="repair-fix-${index}-${j}"${busy ? ' disabled' : ''}>
        ${busy === key ? `<span class="spinner" aria-hidden="true"></span>` : ''}<span>${label}</span>
      </button>${result ? `<span class="rep-result">${esc(result)}</span>` : ''}`
  }).join('')
  const meta = [
    finding.count > 1 ? t('{0} times', finding.count) : t('once'),
    finding.source,
  ].filter(Boolean).map(part => esc(part)).join(' · ')
  return `<article class="rep-item is-${finding.severity}">
    <header>
      <span class="rep-badge">${tx(severityText[finding.severity])}</span>
      <h3>${tx(finding.title)}${finding.subject ? ` <code>${esc(finding.subject)}</code>` : ''}</h3>
      <span class="rep-meta">${meta}</span>
    </header>
    <p>${tx(finding.detail)}</p>
    <details><summary>${tx('What the log says')}</summary><pre>${esc(finding.sample)}</pre></details>
    ${fixes ? `<div class="rep-fixes">${fixes}</div>` : ''}
  </article>`
}

function renderRepair(): string {
  if (!report && !loading) void scan()
  const head = `<div class="rep-head">
      <p>${tx('Reads the log of the last game session and settings.ini, finds the errors that keep the game or one of its features from working, and repairs what can be repaired here. Crashes stay in the crash report.')}</p>
      <div class="rep-actions">
        <button type="button" class="btn sm" data-action="repair-scan"${loading || busy ? ' disabled' : ''}>${tx('Scan again')}</button>
        <button type="button" class="btn sm primary" data-action="repair-quick"${!report || busy || !report.findings.some(f => f.severity !== 'info' && !isHidden(f) && f.fixes.some(isQuick)) ? ' disabled' : ''}>${tx('Repair everything simple')}</button>
      </div>
    </div>`
  if (!report) return `<div class="rep-page">${head}<p class="rep-empty">${tx('Reading the logs…')}</p></div>`
  const shown = report.findings.map((finding, index) => ({ finding, index })).filter(entry => !isHidden(entry.finding))
  const problems = shown.filter(entry => entry.finding.severity !== 'info')
  const info = shown.filter(entry => entry.finding.severity === 'info')
  const counts = (['blocking', 'warning', 'info'] as Severity[]).map(level => {
    const n = shown.filter(entry => entry.finding.severity === level).length
    return `<span class="rep-count is-${level}"><strong>${n}</strong> ${tx(severityText[level])}</span>`
  }).join('')
  const sources = report.sources.map(([name, lines]) => `${esc(name)} (${lines})`).join(', ')
  return `<div class="rep-page">
    ${head}
    <div class="rep-summary">${counts}</div>
    <p class="rep-sources">${report.sessionFound ? tx('Read: {0}', sources) : tx('No game session in the log yet. Play once, then scan again.')}</p>
    ${problems.length ? problems.map(({ finding, index }) => renderFinding(finding, index)).join('') : `<p class="rep-ok">${report.findings.some(f => f.severity !== 'info' && isHidden(f)) ? tx('Everything found has been repaired. Play once, then scan again to check.') : tx('No problem found in the last session.')}</p>`}
    ${info.length ? `<button type="button" class="link-btn rep-more" data-action="repair-info">${showInfo ? tx('Hide the notes') : tx('Show {0} note(s) for information', info.length)}</button>` : ''}
    ${showInfo ? info.map(({ finding, index }) => renderFinding(finding, index)).join('') : ''}
  </div>`
}

export function handleRepairAction(action: string, host: RepairHost): boolean {
  if (!action.startsWith('repair-')) return false
  const fix = /^repair-fix-(\d+)-(\d+)$/.exec(action)
  if (fix) {
    void apply(Number(fix[1]), Number(fix[2]), host)
    return true
  }
  switch (action) {
    case 'repair-scan': void scan(); break
    case 'repair-quick': void applyQuick(); break
    case 'repair-info': showInfo = !showInfo; redraw(); break
    default: return false
  }
  return true
}

export const repairPage: Page = { render: renderRepair }
