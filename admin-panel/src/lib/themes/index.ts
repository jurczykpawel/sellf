/**
 * Theme system — type definitions, Zod schema, and preset loader.
 * Themes are JSON configs that map to CSS custom properties (--sf-*).
 * @see globals.css for the --sf-* variable definitions
 * @see components/providers/whitelabel-provider.tsx for CSS injection
 */

import { z } from 'zod';

// ===== SCHEMA =====

/** What a theme file saved earlier may hold. */
const cssColorPattern = /^(#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)|hsla?\([^)]+\)|[a-z]+)$/;

export function isParseableColor(color: string): boolean {
  try { parseColor(color); return true; } catch { return false; }
}

/** A theme being saved takes the colours the derived shades can be computed from. */
const colorSchema = z.string().refine(isParseableColor, 'Invalid CSS color value');
const cssValueSchema = z.string().min(1).max(200);

const colorsOf = (color: z.ZodType<string>) => z.object({
  accent: color,
  'accent-hover': color,
  'accent-soft': color,
  'accent-med': color.optional(),
  'accent-glow': color.optional(),
  'bg-deep': color,
  'bg-base': color.optional(),
  'bg-raised': color.optional(),
  'bg-float': color.optional(),
  'text-heading': color,
  'text-body': color.optional(),
  'text-muted': color.optional(),
  border: color.optional(),
  'border-accent': color.optional(),
  success: color.optional(),
  warning: color.optional(),
  danger: color.optional(),
});
export const themeColorsSchema = colorsOf(colorSchema);

export const themeTypographySchema = z.object({
  'font-family': cssValueSchema.optional(),
  'font-heading-weight': cssValueSchema.optional(),
  'font-body-weight': cssValueSchema.optional(),
  'font-size-base': cssValueSchema.optional(),
  'letter-spacing-heading': cssValueSchema.optional(),
});

export const themeShapesSchema = z.object({
  'radius-sm': cssValueSchema.optional(),
  'radius-md': cssValueSchema.optional(),
  'radius-lg': cssValueSchema.optional(),
  'radius-full': cssValueSchema.optional(),
  shadow: cssValueSchema.optional(),
  'shadow-accent': cssValueSchema.optional(),
});

const configOf = (colors: typeof themeColorsSchema) => z.object({
  name: z.string().min(1).max(100),
  version: z.string().optional().default('1.0'),
  author: z.string().max(100).optional(),
  colors,
  'colors-light': colors.partial().optional(),
  typography: themeTypographySchema.optional(),
  shapes: themeShapesSchema.optional(),
});
export const themeConfigSchema = configOf(themeColorsSchema);
/** Reading keeps a theme saved earlier; themeToCSS leaves out the shades it cannot compute. */
export const storedThemeSchema = configOf(colorsOf(z.string().regex(cssColorPattern)));

// ===== TYPES =====

export type ThemeConfig = z.infer<typeof themeConfigSchema>;
export type ThemeColors = z.infer<typeof themeColorsSchema>;
export type ThemeTypography = z.infer<typeof themeTypographySchema>;
export type ThemeShapes = z.infer<typeof themeShapesSchema>;

// ===== PRESET LOADER =====

import defaultTheme from './default.json';
import sunsetTheme from './sunset.json';
import oceanTheme from './ocean.json';
import forestTheme from './forest.json';
import minimalLightTheme from './minimal-light.json';
import { deriveAccentText, compositeOver, parseColor, resolveOpaque, pickReadableForeground, FIXED_STATUS_SOFT_TINTS } from './contrast';

export interface ThemePreset {
  id: string;
  theme: ThemeConfig;
}

export const THEME_PRESETS: ThemePreset[] = [
  { id: 'default', theme: defaultTheme as ThemeConfig },
  { id: 'sunset', theme: sunsetTheme as ThemeConfig },
  { id: 'ocean', theme: oceanTheme as ThemeConfig },
  { id: 'forest', theme: forestTheme as ThemeConfig },
  { id: 'minimal-light', theme: minimalLightTheme as ThemeConfig },
];

export function getPresetById(id: string): ThemeConfig | null {
  return THEME_PRESETS.find(p => p.id === id)?.theme ?? null;
}

// ===== CSS VARIABLE MAPPING =====

/**
 * Maps theme JSON color key to --sf-* and --color-sf-* CSS variable pairs.
 * The --sf-* variable is used by direct var() references in CSS.
 * The --color-sf-* variable is used by Tailwind v4 utility classes (bg-sf-*, text-sf-*, etc.).
 * Both must be set as inline styles to override :root and :root:not(.dark) declarations.
 */
const COLOR_MAP: Record<string, { sf: string; color?: string; alsoSet?: { sf: string; color?: string }[] }> = {
  accent:          { sf: '--sf-accent',        color: '--color-sf-accent',        alsoSet: [{ sf: '--sf-accent-bg', color: '--color-sf-accent-bg' }] },
  'accent-hover':  { sf: '--sf-accent-hover',  color: '--color-sf-accent-hover'  },
  'accent-soft':   { sf: '--sf-accent-soft',   color: '--color-sf-accent-soft'   },
  'accent-med':    { sf: '--sf-accent-med',    color: '--color-sf-accent-med'    },
  'accent-glow':   { sf: '--sf-accent-glow',   color: '--color-sf-accent-glow'   },
  'bg-deep':       { sf: '--sf-bg-deep',       color: '--color-sf-deep'          },
  'bg-base':       { sf: '--sf-bg-base',       color: '--color-sf-base'          },
  'bg-raised':     { sf: '--sf-bg-raised',     color: '--color-sf-raised'        },
  'bg-float':      { sf: '--sf-bg-float',      color: '--color-sf-float'         },
  'text-heading':  { sf: '--sf-text-heading',  color: '--color-sf-heading'       },
  'text-body':     { sf: '--sf-text-body',     color: '--color-sf-body'          },
  'text-muted':    { sf: '--sf-text-muted',    color: '--color-sf-muted'         },
  border:          { sf: '--sf-border',         color: '--color-sf-border'        },
  'border-accent': { sf: '--sf-border-accent', color: '--color-sf-border-accent' },
  success:         { sf: '--sf-success',        color: '--color-sf-success'       },
  warning:         { sf: '--sf-warning',        color: '--color-sf-warning'       },
  danger:          { sf: '--sf-danger',         color: '--color-sf-danger',       alsoSet: [{ sf: '--sf-danger-bg', color: '--color-sf-danger-bg' }] },
};

/** Maps theme JSON keys to --sf-* CSS custom properties (+ --color-sf-* for Tailwind v4) */
export function themeToCSS(theme: ThemeConfig, isDark: boolean): Record<string, string> {
  const vars: Record<string, string> = {};

  const colors = isDark ? theme.colors : { ...theme.colors, ...theme['colors-light'] };

  for (const [key, value] of Object.entries(colors)) {
    if (!value) continue;
    const mapping = COLOR_MAP[key];
    if (!mapping) continue;

    vars[mapping.sf] = value;
    if (mapping.color) vars[mapping.color] = value;
    if (mapping.alsoSet) {
      for (const alias of mapping.alsoSet) {
        vars[alias.sf] = value;
        if (alias.color) vars[alias.color] = value;
      }
    }
  }

  // `--sf-*` / `--sf-*-bg` (set above) stay the seller's exact brand/status color — they
  // back solid buttons and dots. The plain `--color-sf-*` tokens are *also* used as text
  // colors though (badges, links, status copy — components using `text-sf-accent` /
  // `text-sf-danger` / etc.), so each is re-derived into an AA-legible variant against the
  // surfaces it actually renders on, instead of reusing the raw brand/status color — which
  // is exactly the near-miss shipped presets used to hit, and what left presets without a
  // `colors-light` override for status colors unreadable in light mode.
  //
  // Target ratio is set above the 4.5 WCAG floor: a real browser's text-contrast
  // measurement (anti-aliasing, nested translucent layers in the actual badge markup)
  // reads a bit lower than compositing just two flat colors predicts, so the extra
  // margin is what actually clears 4.5 in a live page, not just in this calculation.
  const SAFETY_TARGET_RATIO = 5.5;
  const raised = colors['bg-raised'] || colors['bg-base'] || colors['bg-deep'];
  const softTints = isDark ? FIXED_STATUS_SOFT_TINTS.dark : FIXED_STATUS_SOFT_TINTS.light;

  for (const key of ['accent', 'danger', 'warning', 'success'] as const) {
    const raw = colors[key];
    if (!raw || !isParseableColor(raw)) continue;

    const backgrounds = [colors['bg-raised'], colors['bg-base'], colors['bg-deep']].filter(
      (c): c is string => !!c && isParseableColor(c)
    );
    if (raised) {
      const softTint = key === 'accent' ? colors['accent-soft'] : softTints[key];
      if (softTint && isParseableColor(softTint) && isParseableColor(raised)) {
        const badgeBg = compositeOver(parseColor(softTint), resolveOpaque(raised));
        backgrounds.push(`rgb(${badgeBg.r}, ${badgeBg.g}, ${badgeBg.b})`);
      }
    }
    if (backgrounds.length === 0) continue;

    vars[COLOR_MAP[key].color!] = deriveAccentText(raw, backgrounds, SAFETY_TARGET_RATIO);
  }

  // Foreground for text/icons sitting ON TOP of a solid accent/danger/warning/success
  // background (button labels, solid badges) — these backgrounds must stay the
  // seller's exact brand/status color (see above), so unlike the derived text tokens,
  // the fix here is picking white vs. near-black, not adjusting the color itself.
  // `--sf-*-fg` is a plain CSS var (not Tailwind-exposed) — see the
  // `.bg-sf-*-bg { color: var(--sf-*-fg) }` rules in globals.css for how it reaches
  // the ~300 call sites that currently hardcode `text-white` without editing each one.
  for (const key of ['accent', 'danger', 'warning', 'success'] as const) {
    const raw = colors[key];
    if (!raw || !isParseableColor(raw)) continue;
    vars[`--sf-${key}-fg`] = pickReadableForeground(raw).color;
  }

  if (theme.typography) {
    const t = theme.typography;
    if (t['font-family']) vars['--sf-font-family'] = t['font-family'];
    if (t['font-heading-weight']) vars['--sf-font-heading-weight'] = t['font-heading-weight'];
    if (t['font-body-weight']) vars['--sf-font-body-weight'] = t['font-body-weight'];
    if (t['font-size-base']) vars['--sf-font-size-base'] = t['font-size-base'];
    if (t['letter-spacing-heading']) vars['--sf-letter-spacing-heading'] = t['letter-spacing-heading'];
  }

  if (theme.shapes) {
    const s = theme.shapes;
    if (s['radius-sm']) vars['--sf-radius-sm'] = s['radius-sm'];
    if (s['radius-md']) vars['--sf-radius-md'] = s['radius-md'];
    if (s['radius-lg']) vars['--sf-radius-lg'] = s['radius-lg'];
    if (s['radius-full']) vars['--sf-radius-full'] = s['radius-full'];
    if (s.shadow) vars['--sf-shadow'] = s.shadow;
    if (s['shadow-accent']) vars['--sf-shadow-accent'] = s['shadow-accent'];
  }

  return vars;
}
