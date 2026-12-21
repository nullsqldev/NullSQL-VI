import assert from 'node:assert/strict'
import test from 'node:test'
import { SessionStats, compareSessions } from '../src/sessions.ts'

const report = (frames, p99, us) =>
  `INFO times between presents over ${frames} frames: shortest 5.0 ms, median 10.0, 95th percentile 14.0, 99th ${p99}, longest 40.0; change from one to the next: median 1.0 ms, 95th percentile 3.0, largest 20.0; total interval ${us} us`

test('windows add up to an average and a 1% low', () => {
  const s = new SessionStats()
  assert.ok(s.ingest(report(1000, 20, 10_000_000)))
  assert.ok(s.ingest(report(3000, 20, 30_000_000)))
  assert.equal(s.frames, 4000)
  assert.equal(Math.round(s.avgFps), 100)
  assert.equal(Math.round(s.baseLowFps), 50)
  assert.equal(s.worstMs, 40)
  assert.ok(s.usable)
})

test('other lines and invalid windows are ignored; short sessions are not kept', () => {
  const s = new SessionStats()
  assert.equal(s.ingest('60.0 fps, 16.7 ms/frame'), false)
  assert.equal(s.ingest(report(0, 20, 5)), false)
  assert.equal(s.ingest(report(100, 20, 1_000_000)), true)
  assert.equal(s.record('x', 'p'), null)
})

test('sessions with the same settings are merged by playing time, best first', () => {
  const rec = (label, avgFps, lowFps, seconds) => ({ label, endedAt: 1, seconds, frames: 9000, avgFps, lowFps, worstMs: 30, summary: 'Default' })
  const rows = compareSessions([rec('A', 60, 40, 100), rec('B', 90, 50, 60), rec('A', 80, 60, 300)])
  assert.deepEqual(rows.map(r => r.label), ['B', 'A'])
  assert.equal(rows[1].runs, 2)
  assert.equal(rows[1].gameFps, 75)
})

const withFg = (frames, us, mult, median = 10) =>
  `INFO times between presents over ${frames} frames: shortest 5.0 ms, median ${median}, 95th percentile 14.0, 99th 20.0, longest 40.0; change from one to the next: median 1.0 ms, 95th percentile 3.0, largest 20.0; frame generation x${mult}; total interval ${us} us`

test('the runtime-reported multiplier gives the rate shown on screen; menus are left out', () => {
  const s = new SessionStats()
  assert.ok(s.ingest(withFg(2500, 100_000_000, 4)))
  assert.ok(s.ingest(withFg(10, 5_000_000, 1, 400)))
  assert.equal(s.frames, 2500)
  const r = s.record('x', 'p', { mult: 7, gen: 'dlss' })
  assert.equal(r.avgFps, 25)
  assert.equal(r.shownFps, 100)
  assert.equal(r.fgExact, true)
  assert.equal(r.fgMult, 4)
})

test('without a reported multiplier the setting is used and the row is marked as an estimate', () => {
  const s = new SessionStats()
  assert.ok(s.ingest(report(3000, 20, 60_000_000)))
  const r = s.record('x', 'p', { mult: 3, gen: 'dlss' })
  assert.equal(r.shownFps, 150)
  assert.equal(r.fgExact, false)
  const [row] = compareSessions([r])
  assert.equal(row.exact, false)
  assert.equal(row.shownFps, 150)
})

test('a measured multiplier with decimals is used as reported', () => {
  const s = new SessionStats()
  assert.ok(s.ingest(withFg(2500, 50_000_000, '2.20')))
  const r = s.record('x', 'p', { mult: 7, gen: 'dlss' })
  assert.equal(r.avgFps, 50)
  assert.equal(r.shownFps, 110)
  assert.equal(r.fgMult, 2.2)
})

test('an older record shows the multiplier written in its settings, not the measured one', () => {
  const old = { label: 'dlss quality · FG 6x dlss · Textures 1 level down', endedAt: 1, seconds: 180, frames: 9000, avgFps: 37.8, shownFps: 176.5, lowFps: 106, worstMs: 30, summary: 'Profile 1', fgMult: 4.7, fgExact: true }
  assert.equal(compareSessions([old])[0].fgMult, 6)
})

test('with frame generation on, menu windows at x1 do not pull the shown rate down', () => {
  const s = new SessionStats()
  for (let i = 0; i < 6; i++) assert.ok(s.ingest(withFg(300, 5_000_000, 1, 16.7)))
  for (let i = 0; i < 20; i++) assert.ok(s.ingest(withFg(190, 5_000_000, 6, 26)))
  const on = s.record('x', 'p', { mult: 6, gen: 'dlss' })
  assert.equal(on.avgFps, 38)
  assert.equal(on.shownFps, 228)
  assert.equal(on.seconds, 100)
  const off = s.record('x', 'p', { mult: 1, gen: 'dlss' })
  assert.ok(off.shownFps < on.shownFps, 'with generation off the menus still count')
})

test('a session that never generated frames keeps all its windows even if generation was asked for', () => {
  const s = new SessionStats()
  for (let i = 0; i < 10; i++) assert.ok(s.ingest(withFg(300, 5_000_000, 1, 16.7)))
  const r = s.record('x', 'p', { mult: 6, gen: 'dlss' })
  assert.equal(r.shownFps, 60)
})
