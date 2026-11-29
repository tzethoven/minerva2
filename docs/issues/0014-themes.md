# Themes and Appearance

**Type**: AFK

**Status**: done

## Why

v1 has Themes, a Background and Appearance settings. The new Shell has one light and one dark
palette.

## What to build

- v1's Themes ported as CSS custom properties, keeping the names Modules read (`docs/adr/0004`).
- Appearance settings stored per device, as in v1.

## Acceptance criteria

- [x] Every v1 Theme exists, and a Module looks right in each: the Shell's text, the sidebar
      and the Workout Module are checked for contrast of at least 3:1 in all 16, and looked at
      in six (`web/e2e/12-themes.mjs`).

## What building it found

- **v1's `theme.js` is copied into `web/src/theme.js`**, palettes, Backgrounds and canvas effects
  unchanged. v1's DOM-built modal is replaced by `Appearance.tsx`, opened from the sidebar's
  foot, and `chooseTheme` / `chooseBackground` are exported for it.
- **Auto, the Shell's own light and dark, is the default** and follows the device. Every v1
  Theme is beside it. The choice is v1's `minerva-appearance` in `localStorage`, per device, so a
  device keeps what it had. A chosen Background outlives a Theme change, as in v1.
- **The Shell's palette is drawn from v1's five colours** (`:root.themed` in `styles.css`): the
  ones a Module reads, so the two agree in every Theme. The accent is v1's `--red`, which v1's
  Shell used as its accent too.
- The panes stay opaque, so a Background shows behind the transcript only and text never sits
  on an animation.
- **This is Odysseus's AGPL-3.0 code in the new Shell** (`static/THIRD-PARTY.md`): retiring v1's
  Shell in 0016 won't remove the derivation; replacing `theme.js` would.

## Blocked by

0007.
