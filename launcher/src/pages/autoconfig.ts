import './autoconfig.css'
import { autoPreferences, classify, planFor, readPc, sizeForAnswer, type Goal, type Plan, type PcProfile, type PlanContext, type Preferences } from '../autoconfig'
import { applyPreset, presetOverrides } from '../graphics-presets'
import { t } from '../i18n'
import { formatBytes, formatChoiceLabel, settingValue, tx } from '../render'
import { state } from '../state'
import { esc } from '../ui'
import { renderFitBar } from '../vram-fit'
import { type Page, views } from '../views'

type Phase = 'idle' | 'questions' | 'running' | 'done'

type Option = { value: string; label: string; hint?: string; params?: (string | number)[] }
type Question = { id: 'goal' | keyof Preferences; title: string; hint: string; options: () => Option[] }

const goals: Option[] = [
  { value: 'performance', label: 'Performance', hint: 'The smoothest play: more generated frames and lighter details.' },
  { value: 'balanced', label: 'Balanced', hint: 'A good mix of smoothness and picture.' },
  { value: 'quality', label: 'Quality', hint: 'The best picture your video memory allows.' },
]

const auto: Option = { value: 'auto', label: 'Let VODKA decide', hint: 'Chosen from your PC.' }

function sizeOption(answer: Preferences['resolution'], label: string): Option[] {
  const size = sizeForAnswer(answer, screen(), sizes())
  return size ? [{ value: answer, label, hint: '{0}', params: [size.replace('x', '×')] }] : []
}

const questions: Question[] = [
  { id: 'goal', title: 'What matters most to you?', hint: 'This sets the starting point. The next questions refine it.', options: () => goals },
  {
    id: 'resolution', title: 'Which resolution do you want to play at?', hint: 'A higher resolution looks sharper but needs more video memory.',
    options: () => [
      { value: 'auto', label: 'My screen', hint: screenLabel() },
      ...sizeOption('1080', '1080p (Full HD)'),
      ...sizeOption('1440', '1440p (2K)'),
      ...sizeOption('2160', '2160p (4K)'),
    ],
  },
  {
    id: 'frames', title: 'How many generated frames?', hint: 'The game runs at about 30 FPS on its own: generated frames make it smooth. More frames can show small artifacts on fast movement.',
    options: () => [
      auto,
      { value: 'max', label: 'Maximum (6x)', hint: 'The smoothest picture.' },
      { value: 'medium', label: 'Medium (4x)', hint: 'Very smooth, fewer artifacts.' },
      { value: 'low', label: 'Light (2x)', hint: 'The fewest artifacts and the lowest input delay.' },
    ],
  },
  {
    id: 'sharpness', title: 'Sharp picture or more speed?', hint: 'The upscaler renders fewer pixels and rebuilds the picture: the fewer pixels, the faster, but the softer.',
    options: () => [
      auto,
      { value: 'sharp', label: 'Sharpest picture', hint: 'Renders more pixels.' },
      { value: 'fast', label: 'More speed', hint: 'Renders fewer pixels.' },
    ],
  },
  {
    id: 'keep', title: 'If your video memory runs short, what should be kept?', hint: 'Something has to give when the config does not fit.',
    options: () => [
      auto,
      { value: 'resolution', label: 'My resolution', hint: 'Fewer generated frames first.' },
      { value: 'frames', label: 'My generated frames', hint: 'A lower resolution first.' },
    ],
  },
  {
    id: 'world', title: 'How busy should the city be?', hint: 'Crowds, traffic and draw distance mostly cost processor time.',
    options: () => [
      auto,
      { value: 'full', label: 'Full and alive', hint: 'All crowds and traffic, long draw distance.' },
      { value: 'light', label: 'Lighter', hint: 'Fewer people and cars, helps the processor.' },
    ],
  },
  {
    id: 'effects', title: 'Motion blur and depth of field?', hint: 'Cinematic effects. Some players find them blurry.',
    options: () => [
      auto,
      { value: 'on', label: 'Keep them', hint: 'The cinematic look.' },
      { value: 'off', label: 'Turn them off', hint: 'A clearer picture in motion.' },
    ],
  },
  {
    id: 'memory', title: 'How close to your video memory limit?', hint: 'Going over the limit causes stutters and can crash the game.',
    options: () => [
      auto,
      { value: 'safe', label: 'Stay safe', hint: 'A wide margin, the most stable.' },
      { value: 'push', label: 'Push it', hint: 'Uses almost all of it for more detail.' },
    ],
  },
]

const answersKey = 'vodka.autoconfig.answers'

function loadAnswers(): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem(answersKey) ?? '{}') as Partial<Preferences> & { goal?: Goal }
    if (saved.goal && goals.some(item => item.value === saved.goal)) goal = saved.goal
    return { ...autoPreferences, ...saved }
  } catch {
    return { ...autoPreferences }
  }
}

function saveAnswers(): void {
  try { localStorage.setItem(answersKey, JSON.stringify({ ...answers, goal })) } catch { /* session only */ }
}

function screen(): PcProfile['display'] {
  const system = state.system
  return system?.displayWidth && system.displayHeight
    ? { width: system.displayWidth, height: system.displayHeight, hz: system.refreshHz ?? null }
    : null
}

function sizes(): readonly string[] {
  return state.definitions.get('resolution')?.choices ?? []
}

function screenLabel(): string {
  const display = screen()
  return display ? `${display.width}×${display.height}${display.hz ? ` · ${display.hz} Hz` : ''}` : t('Unknown')
}

const stepLabels = ['Graphics card', 'Video memory', 'System memory', 'Processor', 'Display', 'Building your config']
const stepMs = 850

let phase: Phase = 'idle'
let goal: Goal = 'balanced'
let answers: Preferences = loadAnswers()
let question = 0
let step = 0
let pc: PcProfile | undefined
let plan: Plan | undefined
let applied = false
let previous: { launch: Record<string, unknown>; settings: Record<string, string> } | undefined
let timer: ReturnType<typeof setTimeout> | undefined

const consoleNames: Record<string, string> = { 'series-s': 'Series S', 'series-x': 'Series X' }

function redraw(): void {
  if (state.tab === 'AutoConfig') views.renderPane()
}

function stepValue(index: number): string {
  if (!pc) return ''
  switch (index) {
    case 0: return pc.gpu || t('Unknown')
    case 1: return pc.vramGb ? formatBytes(Math.round(pc.vramGb * 2 ** 30)) : t('Unknown')
    case 2: return ramLabel()
    case 3: return state.system?.cpu ? `${state.system.cpu.replace(/\((?:R|TM)\)/g, '').replace(/\s+/g, ' ').trim()} · ${t('{0} threads', pc.threads)}` : t('{0} threads', pc.threads)
    case 4: return displayLabel()
    default: return ''
  }
}

function displayLabel(): string {
  const display = pc?.display
  if (!display) return t('Unknown')
  return `${display.width}×${display.height}${display.hz ? ` · ${display.hz} Hz` : ''}`
}

function ramLabel(): string {
  return pc?.ramGb ? formatBytes(Math.round(pc.ramGb * 2 ** 30)) : t('Unknown')
}

function tierLabel(tier: ReturnType<typeof classify>): string {
  return t({ entry: 'Entry', mid: 'Mid-range', high: 'High-end', ultra: 'Enthusiast' }[tier])
}

function startAnalysis(): void {
  if (phase === 'running') return
  clearTimeout(timer)
  phase = 'running'
  step = 0
  plan = undefined
  applied = false
  previous = undefined
  pc = undefined
  redraw()
  tick()
}

function tick(): void {
  timer = setTimeout(() => {
    // Wait for hardware detection; the analysis never invents numbers.
    if (state.hardwarePending) return tick()
    if (!pc) {
      pc = readPc(state.hardware, state.system)
    }
    step += 1
    if (step >= stepLabels.length) {
      plan = planFor(goal, pc, planContext())
      phase = 'done'
      redraw()
      return
    }
    redraw()
    tick()
  }, stepMs)
}

function planContext(): PlanContext {
  return {
    hw: state.hardware,
    config: state.config,
    current: { ...state.values, ...state.pendingSettingWrites },
    pinned: presetOverrides().map(([key]) => key),
    resolutions: state.definitions.get('resolution')?.choices,
    prefs: answers,
  }
}

function currentValue(line: Plan['lines'][number]): string {
  if (line.target === 'launch') return String(state.config.launch[line.key as keyof typeof state.config.launch])
  return settingValue(line.key)
}

function show(line: Plan['lines'][number], value: string): string {
  if (line.key === 'console') return consoleNames[value] ?? value
  if (line.key === 'useMfgUnlocker' || line.key === 'ultrawide') return value === 'true' ? t('On') : t('Off')
  if (line.key === 'resolution') return /^\d+x\d+$/.test(value) ? value.replace('x', '×') : t('Default')
  if (value === 'default') return t('Default')
  return /%$/.test(value) || /^\d+x$/.test(value) ? value : formatChoiceLabel(value)
}

/** The questions worth asking on this PC: without DLSS frame generation stays at 2x. */
function visibleQuestions(): Question[] {
  const pcNow = state.hardwarePending ? undefined : readPc(state.hardware, state.system)
  return questions.filter(item => item.id !== 'frames' || !pcNow || pcNow.dlss)
}

function answerOf(id: Question['id']): string {
  return id === 'goal' ? goal : answers[id]
}

function optionText(option: Option): string {
  return option.params ? tx(option.hint ?? '', ...option.params) : option.hint ? tx(option.hint) : ''
}

function renderQuestion(): string {
  const list = visibleQuestions()
  const index = Math.min(question, list.length - 1)
  const item = list[index]
  const chosen = answerOf(item.id)
  const options = item.options()
  return `<section class="auto-question" aria-labelledby="auto-q-title">
    <div class="auto-progress" aria-hidden="true">${list.map((_, n) => `<span class="${n < index ? 'done' : n === index ? 'active' : ''}"></span>`).join('')}</div>
    <p class="auto-q-count">${tx('Question {0} of {1}', index + 1, list.length)}</p>
    <h2 id="auto-q-title">${tx(item.title)}</h2>
    <p class="auto-q-hint">${tx(item.hint)}</p>
    <div class="auto-goals auto-options" role="radiogroup" aria-labelledby="auto-q-title" style="--count:${Math.min(options.length, 4)}">${options.map(option => `
      <button type="button" class="auto-goal" role="radio" aria-checked="${option.value === chosen}" data-action="auto-answer-${item.id}-${option.value}">
        <strong>${tx(option.label)}</strong>
        ${option.hint ? `<span>${optionText(option)}</span>` : ''}
      </button>`).join('')}</div>
    <div class="auto-q-actions">
      ${index > 0 ? `<button type="button" class="btn sm ghost" data-action="auto-back">${tx('Back')}</button>` : ''}
      <button type="button" class="btn sm ghost" data-action="auto-skip">${index < list.length - 1 ? tx('Skip the other questions') : tx('Analyze my PC')}</button>
    </div>
  </section>`
}

function answersSummary(): string {
  return visibleQuestions().map(item => {
    const option = item.options().find(entry => entry.value === answerOf(item.id))
    if (!option || option.value === 'auto') return ''
    return `<span class="auto-chip">${tx(option.label)}</span>`
  }).join('')
}

function renderRunning(): string {
  const label = state.hardwarePending ? t('Detecting…') : t(stepLabels[Math.min(step, stepLabels.length - 1)])
  const steps = stepLabels.map((name, index) => {
    const done = index < step
    const active = index === step
    return `<li class="auto-step${done ? ' done' : active ? ' active' : ''}">
      <span class="auto-step-mark" aria-hidden="true">${done ? '✓' : ''}</span>
      <span class="auto-step-name">${tx(name)}</span>
      <span class="auto-step-value">${done ? esc(stepValue(index)) : ''}</span>
    </li>`
  }).join('')
  return `<div class="auto-scan" role="status" aria-live="polite">
    <div class="auto-ring" aria-hidden="true">
      <svg viewBox="0 0 100 100"><circle class="auto-ring-track" cx="50" cy="50" r="42"/><circle class="auto-ring-arc" cx="50" cy="50" r="42"/></svg>
      <span class="auto-ring-label">${esc(label)}</span>
    </div>
    <ul class="auto-steps">${steps}</ul>
  </div>`
}

function proposed(p: Plan, line: Plan['lines'][number]): string {
  return line.target === 'launch' ? String(p.launch[line.key as keyof Plan['launch']]) : p.settings[line.key]
}

function renderResult(): string {
  const p = plan
  if (!p || !pc) return ''
  const rows = p.lines.map(line => {
    const now = currentValue(line)
    const next = proposed(p, line)
    const changed = now !== next
    return `<tr class="${changed ? 'changed' : ''}">
      <td>${tx(line.label)}</td>
      <td class="auto-now">${esc(show(line, now))}</td>
      <td class="auto-new">${esc(show(line, next))}</td>
    </tr>`
  }).join('')
  const changes = p.lines.filter(line => currentValue(line) !== proposed(p, line)).length
  const summary = [
    pc.gpu,
    pc.vramGb ? formatBytes(Math.round(pc.vramGb * 2 ** 30)) : '',
    ramLabel(),
    t('{0} threads', pc.threads),
    pc.display ? displayLabel() : '',
  ].filter(value => value && value !== t('Unknown')).join(' · ')
  const actions = applied
    ? `<span class="auto-applied">${tx('This config is active.')}</span>
       <button type="button" class="btn sm ghost" data-action="auto-undo">${tx('Restore my previous settings')}</button>`
    : changes
      ? `<button type="button" class="btn sm primary" data-action="auto-apply">${tx('Activate this config')}</button>
         <button type="button" class="btn sm ghost" data-action="auto-dismiss">${tx('Not now')}</button>`
      : `<span class="auto-applied">${tx('Your settings already match this config.')}</span>`
  return `<section class="auto-result">
    <header class="auto-result-head">
      <div>
        <h2>${tx('Your config')}</h2>
        <p>${esc(summary)} · ${tx('Class')}: ${esc(tierLabel(pc.tier))}</p>
      </div>
      <div class="auto-q-actions">
        <button type="button" class="btn sm ghost" data-action="auto-edit">${tx('Change my answers')}</button>
        <button type="button" class="btn sm ghost" data-action="auto-analyze">${tx('Analyze again')}</button>
      </div>
    </header>
    ${answersSummary() ? `<div class="auto-chips"><span>${tx('Your answers')}:</span>${answersSummary()}</div>` : ''}
    ${p.fit.budget_gb ? `<div class="auto-fit"><div class="auto-fit-title">${tx('Estimated video memory use')}</div>${renderFitBar(p.fit)}</div>` : ''}
    ${p.notes.length ? `<ul class="auto-notes">${p.notes.map(note => `<li>${tx(note.text, ...(note.params ?? []))}</li>`).join('')}</ul>` : ''}
    <table class="auto-table">
      <thead><tr><th>${tx('Setting')}</th><th>${tx('Now')}</th><th>${tx('Proposed')}</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="auto-actions">${actions}</div>
  </section>`
}

function renderAuto(): string {
  const idle = phase === 'idle'
    ? `<div class="auto-start">
        <h1>${tx('Settings made for your PC')}</h1>
        <p>${tx('Answer a few questions about how you like to play, then let VODKA check your PC. It reads your graphics card, video memory, memory, processor and screen, and builds a config that fits both. Nothing changes until you activate it.')}</p>
        <div class="auto-q-actions">
          <button type="button" class="btn primary" data-action="auto-start">${tx('Start')}</button>
          <button type="button" class="btn ghost" data-action="auto-skip">${tx('Skip the questions')}</button>
        </div>
      </div>`
    : ''
  return `<div class="auto-page">
    ${idle}
    ${phase === 'questions' ? renderQuestion() : ''}
    ${phase === 'running' ? renderRunning() : ''}
    ${phase === 'done' ? renderResult() : ''}
  </div>`
}

function apply(): void {
  if (!plan) return
  previous = {
    launch: Object.fromEntries(Object.keys(plan.launch).map(key => [key, state.config.launch[key as keyof typeof state.config.launch]])),
    settings: Object.fromEntries(Object.keys(plan.settings).map(key => [key, settingValue(key)])),
  }
  applyPreset({ launch: plan.launch, settings: plan.settings }, t('AutoConfig'))
  applied = true
  redraw()
}

function undo(): void {
  if (!previous) return
  applyPreset({ launch: previous.launch, settings: previous.settings }, t('AutoConfig'))
  applied = false
  previous = undefined
  redraw()
}

function answer(id: Question['id'], value: string): void {
  const item = questions.find(entry => entry.id === id)
  if (!item || !item.options().some(option => option.value === value)) return
  if (id === 'goal') goal = value as Goal
  else answers = { ...answers, [id]: value }
  saveAnswers()
  const list = visibleQuestions()
  const index = list.findIndex(entry => entry.id === id)
  if (index >= list.length - 1) startAnalysis()
  else {
    question = index + 1
    redraw()
  }
}

export function handleAutoAction(action: string): boolean {
  if (!action.startsWith('auto-')) return false
  if (action.startsWith('auto-answer-')) {
    if (phase !== 'questions') return true
    const [id, ...rest] = action.slice('auto-answer-'.length).split('-')
    answer(id as Question['id'], rest.join('-'))
    return true
  }
  switch (action) {
    case 'auto-start':
    case 'auto-edit':
      if (phase === 'running') break
      phase = 'questions'
      question = 0
      redraw()
      break
    case 'auto-back':
      question = Math.max(0, question - 1)
      redraw()
      break
    case 'auto-skip': startAnalysis(); break
    case 'auto-analyze': startAnalysis(); break
    case 'auto-apply': apply(); break
    case 'auto-undo': undo(); break
    case 'auto-dismiss': phase = 'idle'; plan = undefined; redraw(); break
    default: return false
  }
  return true
}

export const autoConfigPage: Page = { render: renderAuto }
