import assert from 'node:assert/strict'
import test from 'node:test'
import { classify, gpuPower, outputFor, planFor, readPc } from '../src/autoconfig.ts'

const sizes = ['3840x2400', '3840x2160', '3440x1440', '2560x1600', '2560x1440', '1920x1200', '1920x1080', '1680x1050', '1664x936', '1280x800', '1280x720']
const config = { launch: { console: 'series-s', resolution: 'default', dlssPreset: 'default', dlssInt8: 'off' } }
const card = (gpu, vendorId, arch, vramGb, logicalCores = 12) =>
  ({ gpu, vendorId, arch, vramBytes: vramGb * 2 ** 30, logicalCores, os: 'Windows' })
const rtx4060 = card('NVIDIA GeForce RTX 4060', 0x10de, 'ada', 7.8, 8)
const screen = (width, height, refreshHz) => ({ displayWidth: width, displayHeight: height, refreshHz })
const plan = (goal, hw, display = screen(1920, 1080, 60), ramGb = 32, pinned = []) => {
  const pc = readPc(hw, { cpu: 'cpu', ramBytes: ramGb * 2 ** 30, ...display })
  return planFor(goal, pc, { hw, config, current: {}, pinned, resolutions: sizes })
}
const fg = result => Number.parseInt(result.settings.frame_generation)

test('video memory decides the class', () => {
  assert.deepEqual([5.9, 7.8, 11.8, 23.5].map(classify), ['entry', 'mid', 'high', 'ultra'])
})

test('the model name gives a rough power class', () => {
  const power = (name, vram = 8) => gpuPower(name, vram)
  assert.ok(power('NVIDIA GeForce RTX 4090') > power('NVIDIA GeForce RTX 4070 Ti') && power('NVIDIA GeForce RTX 4070 Ti') > power('NVIDIA GeForce RTX 4060'))
  assert.ok(power('NVIDIA GeForce RTX 4060 Laptop GPU') < power('NVIDIA GeForce RTX 4060'))
  assert.ok(power('AMD Radeon RX 7800 XT') > power('AMD Radeon RX 7600'))
  assert.equal(power('Mystery Adapter', 4), 1)
  assert.equal(power('Mystery Adapter', 24), 5)
})

test('the output size follows the screen and falls back to what the game lists', () => {
  assert.equal(outputFor({ width: 2560, height: 1440, hz: 144 }, sizes), '2560x1440')
  assert.equal(outputFor({ width: 3840, height: 2160, hz: 60 }, sizes), '3840x2160')
  assert.equal(outputFor({ width: 2560, height: 1080, hz: 100 }, sizes), '1920x1080')
  assert.equal(outputFor({ width: 1366, height: 768, hz: 60 }, sizes), '1280x720')
})

test('an 8 GB RTX card gets every goal inside its video memory budget', () => {
  for (const goal of ['performance', 'balanced', 'quality']) {
    const { fit, settings } = plan(goal, rtx4060)
    assert.equal(fit.verdict, 'fits', goal)
    assert.equal(settings.upscaler, 'dlss')
  }
})

test('generated frames stay high whatever the screen, since the game itself is slow', () => {
  const at = (goal, hz) => fg(plan(goal, rtx4060, screen(1920, 1080, hz)))
  assert.equal(at('performance', 60), 6)
  assert.equal(at('performance', 60), at('performance', 240))
  assert.ok(at('balanced', 60) >= 4 && at('quality', 60) >= 4)
  const slowScreen = plan('performance', rtx4060, screen(1920, 1080, 60))
  assert.ok(slowScreen.notes.some(note => note.text.includes('Hz')))
})

test('a 4K screen is not run at 4K on an 8 GB card, and a strong card keeps it', () => {
  const weak = plan('balanced', rtx4060, screen(3840, 2160, 60))
  assert.notEqual(weak.launch.resolution, '3840x2160')
  assert.ok(weak.notes.some(note => note.text.includes('cannot carry')))
  const strong = plan('balanced', card('NVIDIA GeForce RTX 4090', 0x10de, 'ada', 23.5, 24), screen(3840, 2160, 144))
  assert.equal(strong.launch.resolution, '3840x2160')
  assert.equal(strong.settings.upscaler_mode, 'balanced')
})

test('a bigger screen needs a stronger upscaler mode on the same card', () => {
  const order = ['ultra quality', 'quality', 'balanced', 'performance', 'ultra performance']
  const card4070 = card('NVIDIA GeForce RTX 4070 Ti', 0x10de, 'ada', 11.8, 16)
  const mode = (w, h) => order.indexOf(plan('balanced', card4070, screen(w, h, 120)).settings.upscaler_mode)
  assert.ok(mode(3840, 2160) > mode(2560, 1440) && mode(2560, 1440) > mode(1920, 1080))
})

test('goals rank generated frames, and a roomy card keeps full textures', () => {
  const screen165 = screen(2560, 1440, 165)
  const strong = card('NVIDIA GeForce RTX 4090', 0x10de, 'ada', 23.5, 24)
  assert.ok(fg(plan('performance', strong, screen165)) > fg(plan('balanced', strong, screen165)))
  assert.ok(fg(plan('balanced', strong, screen165)) > fg(plan('quality', strong, screen165)))
  assert.equal(plan('quality', strong, screen165).settings.texture_detail, 'full')
})

test('frame generation is the last thing given up: the size goes first, and it never goes off', () => {
  for (const goal of ['performance', 'balanced', 'quality']) {
    const result = plan(goal, rtx4060, screen(2560, 1440, 165))
    assert.notEqual(result.launch.resolution, '2560x1440', goal)
    assert.ok(fg(result) >= 4, goal)
  }
  const tiny = plan('quality', card('GeForce GTX 1660', 0x10de, 'turing', 5.9), screen(2560, 1440, 144))
  assert.notEqual(tiny.settings.frame_generation, 'off')
})

test('heavy lighting models are switched off where the video memory is small', () => {
  const pc = readPc(rtx4060, { cpu: 'cpu', ramBytes: 32 * 2 ** 30, ...screen(1920, 1080, 60) })
  const current = { ray_reconstruction: 'on', neural_rendering: 'on' }
  const small = planFor('quality', pc, { hw: rtx4060, config, current, resolutions: sizes })
  assert.equal(small.settings.ray_reconstruction, 'off')
  assert.equal(small.settings.neural_rendering, 'off')
  const big = card('NVIDIA GeForce RTX 4090', 0x10de, 'ada', 23.5, 24)
  const bigPc = readPc(big, { cpu: 'cpu', ramBytes: 32 * 2 ** 30, ...screen(1920, 1080, 60) })
  const roomy = planFor('quality', bigPc, { hw: big, config, current, resolutions: sizes })
  assert.equal('ray_reconstruction' in roomy.settings, false)
})

test('a weak processor or little memory lowers crowds and traffic', () => {
  const strong = plan('balanced', rtx4060)
  const weak = plan('balanced', card('NVIDIA GeForce RTX 4060', 0x10de, 'ada', 7.8, 4), screen(1920, 1080, 60), 8)
  assert.equal(strong.settings.crowd_density, '100%')
  assert.equal(weak.settings.crowd_density, '75%')
  assert.equal(weak.settings.traffic_density, '75%')
  assert.ok(weak.notes.some(note => note.text.includes('processor')))
})

test('cards without DLSS use FSR and stay at 2x', () => {
  for (const hw of [card('AMD Radeon RX 6600', 0x1002, 'rdna2', 7.9), card('GeForce GTX 1660', 0x10de, 'turing', 6)]) {
    const { settings, launch } = plan('performance', hw, screen(1920, 1080, 144))
    assert.equal(settings.upscaler, 'fsr')
    assert.equal(settings.frame_generator, 'fsr')
    assert.equal(settings.frame_generation, '2x')
    assert.equal(launch.useMfgUnlocker, undefined)
  }
})

test('too little video memory picks the lightest setup and says so', () => {
  const result = plan('quality', card('GeForce GTX 1660', 0x10de, 'turing', 5.9), screen(2560, 1440, 144))
  assert.equal(result.settings.texture_detail, '2 levels down')
  assert.equal(result.launch.console, 'series-s')
  assert.ok(result.notes.some(note => note.text.includes('below')))
})

test('ultrawide support follows the size that was chosen', () => {
  const strong = card('NVIDIA GeForce RTX 4090', 0x10de, 'ada', 23.5, 24)
  assert.equal(plan('balanced', strong, screen(3440, 1440, 100)).launch.ultrawide, true)
  assert.equal(plan('balanced', strong, screen(2560, 1440, 100)).launch.ultrawide, undefined)
})

test('the size is always spelled out, never the console default', () => {
  assert.match(plan('quality', rtx4060).launch.resolution, /^\d+x\d+$/)
  const noScreen = planFor('balanced', readPc(rtx4060, { cpu: 'cpu', ramBytes: 32 * 2 ** 30 }), { hw: rtx4060, config, current: {}, resolutions: sizes })
  assert.equal(noScreen.launch.resolution, '1920x1080')
})

test('settings the player pinned are never written', () => {
  const { settings, lines } = plan('balanced', rtx4060, screen(1920, 1080, 60), 32, ['upscaler', 'frame_generation'])
  assert.equal('upscaler' in settings, false)
  assert.equal('frame_generation' in settings, false)
  assert.equal(lines.some(line => line.key === 'upscaler'), false)
})

const planWith = (goal, hw, prefs, display = screen(1920, 1080, 60)) => {
  const pc = readPc(hw, { cpu: 'cpu', ramBytes: 32 * 2 ** 30, ...display })
  return planFor(goal, pc, { hw, config, current: {}, resolutions: sizes, prefs })
}
const rtx4090 = card('NVIDIA GeForce RTX 4090', 0x10de, 'ada', 23.5, 24)

test('a resolution answer is used, and a size above the screen says so', () => {
  const result = planWith('balanced', rtx4090, { resolution: '1440' })
  assert.equal(result.launch.resolution, '2560x1440')
  assert.ok(result.notes.some(note => note.text.includes('larger than your screen')))
  assert.equal(planWith('balanced', rtx4090, { resolution: '1440' }, screen(3440, 1440, 100)).launch.resolution, '3440x1440')
})

test('keeping the resolution gives up generated frames before the size', () => {
  const kept = planWith('performance', rtx4060, { resolution: '1440', keep: 'resolution' }, screen(2560, 1440, 165))
  const frames = planWith('performance', rtx4060, { resolution: '1440', keep: 'frames' }, screen(2560, 1440, 165))
  assert.ok(fg(frames) >= fg(kept))
  if (kept.launch.resolution === '2560x1440') assert.ok(fg(kept) < 6)
  assert.notEqual(frames.launch.resolution, '2560x1440')
})

test('the frames answer sets the multiplier', () => {
  assert.equal(fg(planWith('performance', rtx4060, { frames: 'low' })), 2)
  assert.equal(fg(planWith('quality', rtx4060, { frames: 'max' })), 6)
})

test('world, effects and sharpness answers are followed', () => {
  const light = planWith('quality', rtx4090, { world: 'light', effects: 'off' })
  assert.equal(light.settings.crowd_density, '50%')
  assert.equal(light.settings.motion_blur, 'off')
  const full = planWith('performance', rtx4060, { world: 'full', effects: 'on' })
  assert.equal(full.settings.crowd_density, '100%')
  assert.equal(full.settings.draw_scale, '100%')
  assert.equal(full.settings.depth_of_field, 'default')
  const order = ['ultra quality', 'quality', 'balanced', 'performance', 'ultra performance']
  const mode = sharpness => order.indexOf(planWith('balanced', rtx4060, { sharpness }).settings.upscaler_mode)
  assert.ok(mode('sharp') < mode('fast'))
})

test('the memory answer moves the margin, and pushing never costs texture detail', () => {
  for (const goal of ['performance', 'balanced', 'quality']) {
    const at = memory => planWith(goal, rtx4060, { memory })
    const level = memory => ['full', '1 level down', '2 levels down'].indexOf(at(memory).settings.texture_detail)
    assert.ok(level('push') <= level('auto'), goal)
    assert.ok(at('safe').fit.estimated_gb <= at('push').fit.estimated_gb, goal)
    assert.ok(at('safe').fit.budget_gb - at('safe').fit.estimated_gb >= 0.6, goal)
  }
})
