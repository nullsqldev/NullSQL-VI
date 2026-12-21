import { icons } from './controls'
import { t } from './i18n'
import { esc, renderSwitch } from './ui'

type ModFile = { name: string; enabled: boolean; conflict: boolean }
type NativeMod = ModFile & { path: string; folder: string; shadowed: boolean; viaViceHook: boolean }
type Vise = {
  enabled: boolean; canToggle: boolean; pluginsDir: string; scriptsDir: string
  watch: boolean; plugins: ModFile[]; scripts: ModFile[]
}
export interface ModList {
  folders: { path: string; exists: boolean; default: boolean; fromEnv: boolean }[]
  mods: NativeMod[]
  noMods: boolean
  warnings: string[]
  vise: Vise | null
}

// Each row is bound to the exact file shown. A rescan or reordering never
// retargets a click to another file at the same position.
export type ModChange =
  | { kind: 'native' | 'vise' }
  | { kind: 'file'; path: string }
  | { kind: 'plugin' | 'script'; name: string }

// The extras shipped with NullSQL get a plain name. VISE's own parts stay
// out of the list: they are switched with "NullSQL extras" as a whole.
const EXTRAS: Record<string, [string, string]> = {
  'nullsql_menu.luau': ['NullSQL menu', 'God mode, infinite ammo and more. F2 in game.'],
  'nullsql_discord.luau': ['Discord status', 'Tells the Discord tab where you are in the game.'],
  'nativequit.asi': ['Quit from the pause menu', 'Adds Quit Game to the pause menu.'],
  'vise-luau.asi': ['Script engine', 'Needed by the menu and the Discord status.'],
}
const HIDDEN = new Set(['vise-luau.asi', 'vise-vfs.asi', 'vise-menu.asi', 'vise-textures.asi', 'vise-mnk.asi',
  'vise-console.asi', 'hello.asi'])

export function renderMods(list: ModList | undefined, extra: string, nativeOff: boolean, busy: boolean) {
  const refresh = `<button type="button" class="btn" id="mods-refresh" data-action="mods-refresh">${icons.refresh}${esc(t('Refresh'))}</button>`
  if (!list) return refresh
  const openButton = (kind: string, label: string, style = '') =>
    `<button type="button" class="btn ${style}" data-action="mods-open" data-folder="${kind}" id="mods-open-${kind}">${icons.folder}${esc(label)}</button>`
  function folder(kind: string, path: string, title: string) {
    return `<div class="mod-folder">
      <div><strong>${esc(title)}</strong><bdi class="mod-path" dir="ltr">${esc(path)}</bdi></div>
      ${openButton(kind, t('Open folder'), 'ghost')}
    </div>`
  }
  function row(label: string, change: ModChange, checked: boolean, note = '', locked = false) {
    const key = encodeURIComponent(JSON.stringify(change))
    const path = change.kind === 'file' ? change.path : ''
    return `<label class="mod-row"${path ? ` title="${esc(path)}"` : ''}><span><bdi>${esc(label)}</bdi>${note ? `<small>${esc(note)}</small>` : ''}</span>
      ${renderSwitch('mod', key, label, checked, busy || locked)}</label>`
  }
  const disabled = nativeOff || list.noMods
  const paused = t('Inactive')
  const conflict = t('File conflict')
  const native = list.folders.map(dir => {
    const kind = dir.default ? 'default' : 'extra'
    const title = dir.fromEnv ? 'LARP_MODS_DIR' : dir.default ? t('Mods folder') : t('Extra mods folder')
    const files = list.mods.filter(file => file.folder === dir.path)
    // The side panel opens the default folder, so its files need no heading.
    return (dir.default ? '' : folder(kind, dir.path, title)) + files.map(file => {
      const note = file.conflict ? conflict : file.shadowed ? t('Duplicate name') : disabled ? paused : file.viaViceHook ? 'ViceHook' : ''
      return row(file.name, { kind: 'file', path: file.path }, file.enabled, note, file.conflict)
    }).join('')
  }).join('')
  const vise = list.vise
  const scriptEngine = vise?.plugins.find(file => file.name.toLowerCase() === 'vise-luau.asi')
  function group(kind: 'plugin' | 'script', files: ModFile[]) {
    return files.filter(file => !HIDDEN.has(file.name.toLowerCase()) ||
      (file === scriptEngine && !file.enabled)).map(file => {
      const known = EXTRAS[file.name.toLowerCase()]
      const inactive = !vise?.enabled || (kind === 'script' && !scriptEngine?.enabled)
      const note = file.conflict ? conflict : inactive ? paused : known ? t(known[1]) : ''
      return row(known ? t(known[0]) : file.name, { kind, name: file.name }, file.enabled, note, file.conflict)
    }).join('')
  }
  // VISE plugins or scripts the player added: their folders and the reload note.
  const own = vise ? [...vise.plugins, ...vise.scripts].some(file => {
    const name = file.name.toLowerCase()
    return !EXTRAS[name] && !HIDDEN.has(name)
  }) : false
  const ownScripts = vise?.scripts.some(file => !EXTRAS[file.name.toLowerCase()]) ?? false
  const visePanel = vise ? `
    <section class="mod-group">
      ${row(t('NullSQL extras'), { kind: 'vise' }, vise.enabled, vise.canToggle ? t('Menu, Discord status and the other extras below.') : t('Check the VISE installation.'), !vise.canToggle)}
      ${group('script', vise.scripts)}
      ${group('plugin', vise.plugins)}
      ${own ? `<div class="mod-folder"><div>${ownScripts && !vise.watch ? `<p>${esc(t('Live reload is off.'))}</p>` : ''}</div>
        <div class="mod-buttons">${openButton('plugins', t('Plugins'), 'ghost')}${openButton('scripts', t('Scripts'), 'ghost')}</div></div>` : ''}
    </section>` : ''
  const on = list.mods.filter(file => file.enabled && !file.conflict && !file.shadowed).length
  return `<div class="mods-page">
    <div class="page-head">
      <div><h1>${esc(!list.mods.length ? t('No native mods found.') : disabled ? t('Mods are off') : t('{0} of {1} mods are on', on, list.mods.length))}</h1>
        <p>${esc(t('Changes apply the next time you play.'))}</p></div>
      ${row(t('Native mods'), { kind: 'native' }, !disabled, list.noMods ? 'LARP_NO_MODS=1' : '', list.noMods)}
    </div>
    <div class="page-cols"><div class="page-main mod-list">
    ${busy ? `<p class="callout" role="status">${esc(t('Stop the current operation before changing mods.'))}</p>` : ''}
    ${list.warnings.length ? `<details class="mod-warning"><summary>${esc(t('Check your mod folders.'))}</summary>
      ${list.warnings.map(warning => `<bdi class="mod-path">${esc(warning)}</bdi>`).join('')}</details>` : ''}
    <section class="mod-group${disabled ? ' is-off' : ''}">
      ${list.folders.length ? native : `<p class="mod-note">${esc(t('Check the game folder and VODKA core in Settings → Launcher → Folders.'))}</p>`}
    </section>
    ${visePanel}
    <div class="mod-folder extra-folder">
      <div><strong>${esc(t('Extra mods folder'))}</strong>
        <p>${esc(t('Optional. Mods here load first.'))}</p>
        ${extra && !list.folders.some(f => f.path === extra) ? `<bdi class="mod-path" dir="ltr">${esc(extra)}</bdi>` : ''}
      </div>
      <div class="mod-buttons">
        ${extra ? `<button type="button" id="mods-clear" class="btn ghost" data-action="mods-clear" ${busy ? 'disabled' : ''}>${esc(t('Clear'))}</button>` : ''}
        <button type="button" id="mods-browse" class="btn" data-action="mods-browse" ${busy ? 'disabled' : ''}>${esc(t('Browse'))}</button>
      </div>
    </div>
    <div class="mod-folder"><p>${esc(t('Check Logs for mods that failed to load.'))}</p>
      <button type="button" class="btn" data-tab="Logs">${esc(t('Logs'))}</button></div>
    </div>
    <aside class="side-card">
      <h2>${esc(t('Add a mod'))}</h2>
      <p>${esc(t('Only add mods you trust. Copy .dll or .asi files directly into the mods folder.'))}</p>
      ${list.folders.some(dir => dir.default) ? openButton('default', t('Open mods folder')) : ''}
      ${refresh}
    </aside></div>
  </div>`
}
