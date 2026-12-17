import type { PresetId, Theme } from './types'

export interface ThemeTokenMeta {
  key: string
  label: string
  group: 'core' | 'detail'
}

export interface PalettePreset {
  id: PresetId
  backendPreset: 'obsidian'
  name: string
  tagline: string
  scheme: 'dark' | 'light'
  tokens: Record<string, string>
}

export const THEME_TOKENS: ThemeTokenMeta[] = [
  { key: 'bg', label: 'Base', group: 'core' },
  { key: 'surface', label: 'Surface', group: 'core' },
  { key: 'fg', label: 'Text', group: 'core' },
  { key: 'accent', label: 'Accent', group: 'core' },
  { key: 'bg-elevated', label: 'Panel', group: 'detail' },
  { key: 'surface-hover', label: 'Surface Hover', group: 'detail' },
  { key: 'border', label: 'Hairline', group: 'detail' },
  { key: 'border-strong', label: 'Strong Border', group: 'detail' },
  { key: 'fg-muted', label: 'Muted Text', group: 'detail' },
  { key: 'fg-subtle', label: 'Subtle Text', group: 'detail' },
  { key: 'accent-fg', label: 'Accent Text', group: 'detail' },
  { key: 'ok', label: 'Ready / OK', group: 'detail' },
  { key: 'warn', label: 'Caution', group: 'detail' },
  { key: 'danger', label: 'Error', group: 'detail' },
]

export const CORE_TOKEN_KEYS = ['bg', 'surface', 'fg', 'accent'] as const

const NULLSQL_TOKENS: Record<string, string> = {
  bg: '#000000',
  'bg-elevated': '#080808',
  surface: '#111111',
  'surface-hover': '#1d1d1d',
  border: '#2c2c2c',
  'border-strong': '#6b3fa8',
  fg: '#ffffff',
  'fg-muted': '#c2c2c2',
  'fg-subtle': '#808080',
  accent: '#a855f7',
  'accent-fg': '#ffffff',
  ok: '#e9d5ff',
  warn: '#c4b5fd',
  danger: '#f472b6',
}

export const PALETTE_PRESETS: PalettePreset[] = [
  {
    id: 'obsidian' as PresetId,
    backendPreset: 'obsidian',
    name: 'NullSQL',
    tagline: 'Black, white & violet',
    scheme: 'dark',
    tokens: { ...NULLSQL_TOKENS },
  },
]

const HEX_RE = /^#[\da-f]{6}$/i

export function isValidHex(value: string): boolean {
  return HEX_RE.test(value.trim())
}

export function normalizeHex(value: string): string {
  return value.trim().toLowerCase()
}

export function getPreset(_id?: PresetId): PalettePreset {
  return PALETTE_PRESETS[0]
}

export function detectActivePreset(_theme?: Theme): PresetId {
  return PALETTE_PRESETS[0].id
}

export function hasCustomTokenOverrides(theme: Theme): boolean {
  return Object.keys(theme.colors).length > 0
}

export function buildThemeForPreset(_id?: PresetId): Theme {
  return {
    preset: 'obsidian',
    colors: {},
  }
}

export function resolveEffectiveTokens(theme: Theme): Record<string, string> {
  const resolved: Record<string, string> = { ...NULLSQL_TOKENS }
  for (const { key } of THEME_TOKENS) {
    const override = theme.colors[key]
    if (override && isValidHex(override)) {
      resolved[key] = normalizeHex(override)
    }
  }
  return resolved
}

export function contrastInkForHex(hex: string): string {
  const clean = hex.replace('#', '')
  const r = Number.parseInt(clean.slice(0, 2), 16)
  const g = Number.parseInt(clean.slice(2, 4), 16)
  const b = Number.parseInt(clean.slice(4, 6), 16)
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
  return luminance > 0.54 ? '#0c0c0c' : '#ffffff'
}

export function applyThemeToDocument(theme: Theme): void {
  const root = document.documentElement
  root.dataset.theme = 'nullsql'
  for (const { key } of THEME_TOKENS) {
    const custom = theme.colors[key]
    if (custom && isValidHex(custom)) {
      root.style.setProperty('--' + key, normalizeHex(custom))
    } else {
      root.style.removeProperty('--' + key)
    }
  }
}

export function formatCssTokensSnippet(theme: Theme): string {
  const active = getPreset()
  const resolved = resolveEffectiveTokens(theme)
  const lines = THEME_TOKENS.map(({ key }) => `  --${key}: ${resolved[key]};`)
  return `/* VODKA Launcher — ${active.name} Palette */\n:root {\n  color-scheme: ${active.scheme};\n${lines.join('\n')}\n}\n`
}

export function themeToCss(theme: Theme): string {
  return formatCssTokensSnippet(theme)
}
