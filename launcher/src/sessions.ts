// Per-session frame statistics read from the runtime's "times between presents" reports,
// kept so different settings can be compared by what they actually delivered.
const STORE = 'vodka.sessions'
const MAX_RECORDS = 80
const MIN_FRAMES = 2000

export interface SessionRecord {
  label: string
  endedAt: number
  seconds: number
  frames: number
  /** The title's own frames per second, before frame generation. */
  avgFps: number
  /** Frames per second shown on screen, frame generation included. Older records lack it. */
  shownFps?: number
  /** The 1% low of the shown frames. */
  lowFps: number
  worstMs: number
  summary: string
  /** The multiplier measured on screen, used for the rates. */
  fgMult?: number
  /** The multiplier chosen in the settings, shown as is (×3, ×4, ...). */
  fgSet?: number
  fgGen?: string
  /** The runtime reported the multiplier itself, rather than it being taken from the settings. */
  fgExact?: boolean
}

const REPORT = /\btimes between presents over (\d+) frames:.*?median ([\d.]+),\s*95th percentile ([\d.]+),\s*99th ([\d.]+),\s*longest ([\d.]+);.*\btotal interval (\d+) us\b/
const FG_REPORT = /\bframe generation x(\d+(?:\.\d+)?)\b/
/** A window this slow is a menu or a loading screen, not play. */
const SLOWEST_MEDIAN_MS = 100

/** A window reported at this multiplier or less had no generated frames: a menu, a loading screen or a cutscene. */
const IDLE_MULTIPLIER = 1.05

interface Totals { frames: number; micros: number; p99Weighted: number; shown: number; multWeighted: number }
const empty = (): Totals => ({ frames: 0, micros: 0, p99Weighted: 0, shown: 0, multWeighted: 0 })

/** Accumulates the report windows of one play session. */
export class SessionStats {
  frames = 0
  micros = 0
  private p99Weighted = 0
  private shown = 0
  private multWeighted = 0
  /** The windows reported without generated frames, kept apart so they can be left out when generation is on. */
  private idle = empty()
  private reported = false
  worstMs = 0

  ingest(text: string): boolean {
    const m = REPORT.exec(text)
    if (!m) return false
    const frames = Number(m[1])
    const median = Number(m[2])
    const p99 = Number(m[4])
    const longest = Number(m[5])
    const us = Number(m[6])
    if (![frames, median, p99, longest, us].every(Number.isFinite) || frames <= 0 || us <= 0 || p99 <= 0) return false
    if (median > SLOWEST_MEDIAN_MS) return true
    const fg = FG_REPORT.exec(text)
    const mult = fg ? Math.max(1, Number(fg[1])) : 1
    if (fg) this.reported = true
    this.frames += frames
    this.micros += us
    this.p99Weighted += p99 * frames
    this.shown += frames * mult
    this.multWeighted += mult * frames
    if (fg && mult < IDLE_MULTIPLIER) {
      this.idle.frames += frames
      this.idle.micros += us
      this.idle.p99Weighted += p99 * frames
      this.idle.shown += frames * mult
      this.idle.multWeighted += mult * frames
    }
    this.worstMs = Math.max(this.worstMs, longest)
    return true
  }

  get seconds(): number { return this.micros / 1e6 }
  get avgFps(): number { return this.micros > 0 ? this.frames * 1e6 / this.micros : 0 }
  get usable(): boolean { return this.frames >= MIN_FRAMES }
  get exact(): boolean { return this.reported }
  /** The average frame generation multiplier the runtime reported (1 when it reported none). */
  get mult(): number { return this.frames > 0 ? this.multWeighted / this.frames : 1 }
  /** The title's frame rate for its slowest 1% of frames, averaged over the windows by their size. */
  get baseLowFps(): number { return this.frames > 0 && this.p99Weighted > 0 ? 1000 / (this.p99Weighted / this.frames) : 0 }

  record(label: string, summary: string, fg?: { mult: number; gen: string }, now = Date.now()): SessionRecord | null {
    if (!this.usable) return null
    // With generation on, windows without generated frames are menus and loading, not play: leave them out
    // when enough play remains, so the rates match what the player sees in game.
    const playing = this.frames - this.idle.frames
    const leaveOut = (fg?.mult ?? 1) > 1 && playing >= MIN_FRAMES
    const idle = leaveOut ? this.idle : empty()
    const frames = this.frames - idle.frames
    const micros = this.micros - idle.micros
    const p99Weighted = this.p99Weighted - idle.p99Weighted
    const multWeighted = this.multWeighted - idle.multWeighted
    const avgFps = micros > 0 ? frames * 1e6 / micros : 0
    const baseLow = frames > 0 && p99Weighted > 0 ? 1000 / (p99Weighted / frames) : 0
    const measured = frames > 0 ? multWeighted / frames : 1
    const mult = this.reported ? measured : Math.max(1, fg?.mult ?? 1)
    const r1 = (n: number) => Math.round(n * 10) / 10
    return {
      label,
      endedAt: now,
      seconds: Math.round(micros / 1e6),
      frames,
      avgFps: r1(avgFps),
      shownFps: r1(avgFps * mult),
      lowFps: r1(baseLow * mult),
      worstMs: r1(this.worstMs),
      summary,
      fgMult: r1(mult),
      fgExact: this.reported,
      ...(fg ? { fgGen: fg.gen, fgSet: Math.max(1, Math.round(fg.mult)) } : {}),
    }
  }
}

export interface LabelSummary {
  label: string
  runs: number
  seconds: number
  /** The title's own rate. */
  gameFps: number
  /** What reached the screen, frame generation included. */
  shownFps: number
  lowFps: number
  worstMs: number
  summary: string
  lastAt: number
  fgMult: number
  fgGen: string
  /** Every session had its multiplier reported by the runtime. */
  exact: boolean
}

/** One line per label, weighted by how long each session ran. Best shown rate first. */
export function compareSessions(records: SessionRecord[]): LabelSummary[] {
  const groups = new Map<string, SessionRecord[]>()
  for (const record of records) groups.set(record.label, [...(groups.get(record.label) ?? []), record])
  const r1 = (n: number) => Math.round(n * 10) / 10
  return [...groups.entries()].map(([label, list]) => {
    const seconds = list.reduce((sum, r) => sum + r.seconds, 0) || 1
    const shownOf = (r: SessionRecord) => r.shownFps ?? r.avgFps * Math.max(1, r.fgMult ?? 1)
    const weighted = (pick: (r: SessionRecord) => number) => list.reduce((sum, r) => sum + pick(r) * r.seconds, 0) / seconds
    const latest = list.reduce((a, b) => (b.endedAt > a.endedAt ? b : a))
    return {
      label,
      runs: list.length,
      seconds,
      gameFps: r1(weighted(r => r.avgFps)),
      shownFps: r1(weighted(shownOf)),
      lowFps: r1(weighted(r => r.lowFps)),
      worstMs: Math.max(...list.map(r => r.worstMs)),
      summary: latest.summary,
      lastAt: latest.endedAt,
      fgMult: latest.fgSet ?? labelMultiplier(label) ?? Math.max(1, Math.round(latest.fgMult ?? 1)),
      fgGen: latest.fgGen ?? '',
      exact: list.every(r => r.fgExact === true),
    }
  }).sort((a, b) => b.shownFps - a.shownFps)
}

/** The multiplier written in a label ("... FG 6x dlss ..."), for sessions saved before the setting was kept. */
function labelMultiplier(label: string): number | null {
  const m = /\bFG (\d)x\b/.exec(label)
  return m ? Math.max(1, Number(m[1])) : null
}

export function readSessions(): SessionRecord[] {
  try {
    const raw = window.localStorage.getItem(STORE)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed)
      ? parsed.filter((r): r is SessionRecord => !!r && typeof r.label === 'string' && Number.isFinite(r.avgFps) && Number.isFinite(r.seconds))
      : []
  } catch {
    return []
  }
}

function writeSessions(records: SessionRecord[]): void {
  try {
    window.localStorage.setItem(STORE, JSON.stringify(records.slice(-MAX_RECORDS)))
  } catch {
    /* storage unavailable: the comparison simply stays empty */
  }
}

export function addSession(record: SessionRecord): void {
  writeSessions([...readSessions(), record])
}

export function clearSessions(): void {
  try {
    window.localStorage.removeItem(STORE)
  } catch {
    /* nothing stored */
  }
}

/** The multiplier a frame generation setting stands for: "3x" is 3, anything else is no generation. */
export function fgMultiplier(value: string): number {
  const m = /^(\d)x$/.exec(value)
  return m ? Math.max(1, Number(m[1])) : 1
}
