---
name: LingQ Sentence Playback Companion
description: A quiet video-first control layer for LingQ Sentence View
colors:
  playback-violet: "#5c5ce0"
  playback-violet-dark: "#8f8ff0"
  hover-tint: "rgb(127 127 127 / 10%)"
  divider: "currentColor at 12% opacity"
  menu-surface: "Canvas"
  menu-text: "CanvasText"
  menu-surface-dark: "#2d3238"
  menu-text-dark: "#e8eaed"
  focus-ring: "Highlight"
typography:
  footer-label:
    fontFamily: "inherit"
    fontSize: "0.875rem (0.65rem below 850px, as LingQ)"
    fontWeight: 400
  menu-name:
    fontFamily: "inherit"
    fontSize: "0.875rem"
    fontWeight: 600
  caption:
    fontFamily: "inherit"
    fontSize: "0.75rem"
    fontWeight: 400
rounded:
  item: "8px"
  menu: "12px"
  kbd: "4px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  player-gap: "24px"
elevation:
  menu: "0 8px 28px rgb(9 26 47 / 18%), 0 0 0 1px rgb(127 127 127 / 18%)"
  menu-dark: "0 8px 28px rgb(0 0 0 / 45%), 0 0 0 1px rgb(255 255 255 / 8%)"
components:
  footer-item:
    backgroundColor: "transparent"
    textColor: "inherit"
    rounded: "{rounded.item}"
    padding: "6px 12px"
    minWidth: "64px"
    minHeight: "44px"
    icon: "22px line icon, 1.3 stroke, currentColor"
  playback-mode-menu:
    backgroundColor: "{colors.menu-surface}"
    textColor: "{colors.menu-text}"
    rounded: "{rounded.menu}"
    padding: "6px"
    width: "20rem"
    shadow: "{elevation.menu}"
  playback-mode-option-selected:
    backgroundColor: "{colors.playback-violet} at 12%"
    checkColor: "{colors.playback-violet}"
    rounded: "{rounded.item}"
    minHeight: "44px"
---

# Design System: LingQ Sentence Playback Companion

**North star: "Quiet Instrument Panel."** The companion supports LingQ's sentence, vocabulary workflow, and YouTube player without competing with them. It inherits LingQ's type and text color and adds one accent. `src/styles.css` holds the values; this file holds the rules behind them.

## Color

- **The One Accent Rule.** Playback Violet marks only the selected choice in the Playback Mode menu and the settings panel. Footer items stay neutral like LingQ's own, and no other accent color is added.
- The dark violet exists to keep the check above 3:1 against the dark menu surface; any dark color change must hold that floor.
- Violet means selection, never a value: Timing Offset shows its value in plain text with no violet.
- A popover's surface and text are always set as a pair and the text is never inherited, so a LingQ reader theme can't leave light text on a light surface.
- LingQ keeps `is-light-theme` set in its dark theme, so dark styles key on `theme-luminosity-dark`. That rule also sets `color-scheme: dark` so the native seconds list in the settings panel opens dark.

## Elevation and shape

- **The Flat-by-Default Rule.** In-flow controls get no shadow, border, or blur. Only a surface that overlaps other content (the Playback Mode menu, the settings panel, a visible status, a compact hover caption) is elevated, with a soft shadow plus a 1px hairline ring that keeps its edge crisp in dark.
- Radii stay modest and never pill-like: 8px for items and options, 12px for popovers, 4px for key chips.
- In Focus Mode, Play or Pause is the one filled control: a 56px disc in the text color with a `Canvas` icon, so it inverts with the theme. It isn't elevated and never uses violet.

## Footer layout

- The companion's items sit after LingQ's `section--last` and match its two rows, so icons and label baselines line up with *Review Sentence*. They always stay in LingQ's single footer row.
- Below a `37rem` footer content box (LingQ's 480px footer under a 640px viewport, or its 600px footer beside the word panel at about 1024px), items drop their labels and keep 44px icon targets.
- Width stability: a label that changes, like the Playback Mode and its Boundary Delay countdown, stacks every variant in one grid cell, so the item keeps its widest width and the footer never shifts. Any new changing label, such as a speed rate in the normal footer, needs the same.
- Popovers align to their button's right edge so they never overflow the viewport's right side. The readiness status sits out of flow above the footer's end and ignores the pointer, so it never moves the footer or blocks what's beneath it.

## Semantics

- Replay's accessible name is "Replay Now" with `aria-keyshortcuts="R"`. The Playback Mode button is a menu button (`aria-haspopup="menu"`, `aria-expanded`) named "Playback Mode: <label>", and its name stays that during a countdown. Settings uses `aria-haspopup="dialog"`. Focus is named "Focus Mode"; Speed is named "Speed: 0.75x". Compact items keep these names; the hover caption is generated content, so screen readers hear the name once.
- Menu options are `menuitemradio`s; settings rows wrap native radios that stay focusable but unseen, and the row shows the focus ring and the selection.
- The readiness status is a polite, atomic live region, visible only when the reader must wait or act. "Video ready." stays announced but visually hidden.

## Restraint

- The shortcuts line at the foot of the Playback Mode menu replaces a separate help button. Don't add help, status, or other permanent footer clutter.
- Don't add cards, decorative shadows, gradients, new fonts, or extra accent colors.
- Don't restyle LingQ-owned UI, with two exceptions: Sentence Visibility hides the real sentence in place and adds only its caption, and Focus Mode lays out LingQ's own reader while it's on and restores it exactly on exit.
