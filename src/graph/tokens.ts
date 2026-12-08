// Text sizes, defined once, matching what Orca's own panel components draw (the PR Reviews panel
// uses those components). Taken from Orca 1.4.292's renderer, not guessed:
//  - Sizes: the Tailwind theme in out/renderer/assets/client-*.css (root 16px; plugin panels are not
//    under `.native-chat-appearance`, the only place Orca rescales them):
//      --text-2xs .6875rem = 11px, --text-xs .75rem = 12px, --text-sm .875rem = 14px, --text-base 1rem = 16px.
//  - What each component uses: PluginDeclarativeView-*.js
//      Heading level 1 `text-base font-semibold`, level 2 `text-sm font-semibold`,
//      level 3 `text-2xs font-semibold uppercase tracking-wider`;
//      Text `size` defaults to `sm` (`xs` for small print), weight regular|medium|semibold;
//      Badge (space-window-state-*.js `data-slot="badge"`) `text-xs font-medium px-2 py-0.5 rounded-full`;
//      Button / IconButton size `sm` = h-8 / size-8 (32px), icon 16px.

export interface Font {
  px: number
  weight: 400 | 500 | 600
  /** Line height in px (Tailwind's --text-*--line-height). */
  line: number
}

export const TYPE = {
  /** The panel's name: Heading level 1. */
  title: { px: 16, weight: 600, line: 24 },
  /** A task card's key: Heading level 2. */
  heading: { px: 14, weight: 600, line: 20 },
  /** A card's title, buttons and selects: Text (default size sm). */
  body: { px: 14, weight: 400, line: 20 },
  /** Meta lines and counts: Text size sm, muted. */
  secondary: { px: 14, weight: 400, line: 20 },
  /** Node names in the flow: Text size xs, weight medium. */
  label: { px: 12, weight: 500, line: 16 },
  /** Chat titles under nodes, summaries, the legend: Text size xs, muted. */
  small: { px: 12, weight: 400, line: 16 },
  /** PR and review pills: Badge. */
  badge: { px: 12, weight: 500, line: 16 }
} as const satisfies Record<string, Font>

/** Badge box: py-0.5 around a 16px line, px-2. */
export const BADGE = { h: 20, padX: 8 }
/** Button and IconButton at size sm. */
export const CONTROL = { h: 32, icon: 16 }

/** The tokens as CSS custom properties, so style.ts never repeats a number. */
export const typeVars = (): string =>
  Object.entries(TYPE)
    .map(([k, f]) => `--mv-${k}: ${f.px}px; --mv-${k}-weight: ${f.weight}; --mv-${k}-line: ${f.line}px;`)
    .join(' ') + ` --mv-badge-h: ${BADGE.h}px; --mv-badge-pad: ${BADGE.padX}px; --mv-control-h: ${CONTROL.h}px; --mv-icon: ${CONTROL.icon}px;`
