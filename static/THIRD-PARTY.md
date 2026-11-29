# Third-party frontend assets

`static/style.css` and `static/fonts/Inter-*.woff2` are taken from
[Odysseus](https://github.com/odysseus-dev/odysseus), which is licensed
**AGPL-3.0-or-later**. `static/fonts/FiraCode-*.woff2` is Fira Code (SIL Open
Font License 1.1), redistributed by Odysseus.

Minerva reuses the stylesheet and its DOM class names deliberately — see
[docs/adr/0004](../docs/adr/0004-buildless-frontend-and-module-isolation.md).
It also lifts a small amount of Odysseus's JavaScript, all of it in
[`static/js/theme.js`](./js/theme.js): the Theme palette table, the per-Theme
Background, effect-colour and intensity defaults, the seven canvas Background
effects and `hexToRgb` (from Odysseus's `static/js/color/hex.js`). Keeping it in
one file is deliberate, so replacing it stays a single-file job. None of the rest
is used — it is written against Odysseus's own HTTP API and message format,
neither of which Minerva has.

**The new Shell (`web/`) carries the same code**: `web/src/theme.js` is that file, copied for
Themes and Backgrounds (docs/issues/0014). So retiring v1's Shell does not end the AGPL-3.0
derivation; replacing `theme.js` does, and it is still a single-file job.

## What this means

Minerva's frontend is a derivative work of an AGPL-3.0 project. That is fine
while Minerva stays private. **Publishing Minerva would place the whole
application under AGPL-3.0.** If that is unacceptable, this stylesheet has to be
replaced first — and the lifted Theme and Background code rewritten with it.

## Class names the CSS expects

Rules Minerva's markup is written against, so a future prune knows what to keep.

**An unprefixed class is Odysseus's; a `minerva-` class is Minerva's own**
([docs/adr/0021](../docs/adr/0021-an-unprefixed-class-is-odysseus-a-minerva-class-is-minervas.md)).
Every unprefixed name below is a deliberate reuse. Anything Minerva invents is prefixed, because
naming a new element after an Odysseus one it did not know about inherits that element's styling
silently — which is how every Memory row came to be drawn as a bordered card.

The rule has a second half, and it is the weaker one: **read the class before borrowing
it.** A borrowed class can withhold behaviour as easily as it can add it. `.modal` is
not a dialog in this stylesheet — it is a *tool-window* overlay, `background: none;
pointer-events: none`, because Odysseus's modals are draggable, minimisable and stacked
over a chat that stays usable. A dialog there is `.modal` **plus** an id rule that
re-adds the backdrop. That is why `#styled-confirm-overlay` worked and the Appearance
modal, built from the same class, had no backdrop and could not be clicked away.
Minerva's own `.minerva-dialog` carries those declarations now, and both dialogs wear
it.

The rule has a third half, and it is the easiest to miss: **a borrowed class carries the
place it was written for.** Position, direction, size floors, the sign of a shadow. The
Space switcher's menu opened with no height at all because `.model-picker-menu` is a
drop-*up* for the composer's chat bar and `#spaces-menu` set `top` without clearing
`bottom` — an absolutely positioned box with both offsets and `height: auto` is
over-constrained. It was clipped on the right because `min-width: 260px` is wider than the
240px column, and invisible in the dark Theme because its `--panel` surface is the
sidebar's own colour. Borrow the surface; own the place, and answer *every* declaration
that encodes the old one. Colours that have to read as "in front" are mixes against `--fg`,
not `--panel` or `--bg`, because those two invert between Themes.

| Selector | Role |
| --- | --- |
| `:root`, `:root.light` | 46 theme custom properties (`--bg`, `--fg`, `--panel`, `--border`, `--red`, `--accent`) |
| `.sidebar`, `.sidebar-inner`, `.sidebar-header`, `.sidebar-brand`, `.section`, `.section.collapsed`, `.section-header-flex`, `.section-title`, `.section-collapse-btn`, `.section-collapse-chevron` | Left rail. A section header must be a `.section-header-flex` — Odysseus styles `.section-title` only *inside* one, so a bare `<span class="section-title">` gets none of it |
| `.model-picker-btn`, `.model-picker-menu` | The Space switcher: the current Space, and the menu of the others. Borrowed for the surface only — both were written for the composer's chat bar, a 21px ghost control opening **upwards** into a wide pane, and this is a 30px field opening **downwards** inside a 240px column. Minerva answers the geometry that encodes that: `bottom: auto` (without it the menu is over-constrained and collapses to zero height), `min-width: 0` (260px is wider than the column), `transform-origin: top left`, a downward shadow, and an `--fg`-mix surface, since the vendored `--panel` is the sidebar's own colour. `.minerva-switch-chevron` is Minerva's: two chevrons, not a rotating disclosure triangle |
| `.sidebar-user-bar`, `.user-bar-left`, `.user-bar-name` | The pinned bar below the sidebar's floor, which opens Appearance. `.user-bar-actions` / `.user-bar-btn` are deliberately **not** used: that slot is where Odysseus puts a dark/light toggle, so anything in it reads as a second control |
| `.sidebar-action-icon`, `.sidebar-notif-dot` | The `+` on the new-Conversation row, and the dot on a collapsed Memory section |
| `.list-item`, `.list-item.active`, `.grow` | A Space row and a Destination row |
| `.session-item`, `.session-menu-btn`, `.session-dropdown-menu` | A Conversation row and its actions menu. Odysseus hides the button below 768px and expects a swipe there instead; Minerva overrides that with the `.hamburger` reveal — zero width until hover, permanently visible under `(hover: none)` — because the swipe is not wired up |
| `.dropdown`, `.dropdown.show`, `.dropdown-item`, `.dropdown-item-danger` | The row menu's dropdown and its destructive Delete item |
| `.modal`, `.modal-content`, `.modal-header`, `.modal-body`, `.modal-footer`, `.modal-close`, `#styled-confirm-overlay`, `.styled-confirm-box`, `.confirm-btn`, `.confirm-btn-secondary`, `.confirm-btn-primary`, `.confirm-btn-danger` | The confirm overlay behind Delete. **`.modal` is a tool-window overlay, not a dialog**: undimmed and `pointer-events: none`, so a backdrop click passes straight through it. Minerva's dialogs pair it with `.minerva-dialog`, which is what supplies the backdrop, the blur and the pointer events — the confirm overlay only ever had them because `#styled-confirm-overlay` re-adds all three |
| `.hamburger-btn` | The ☰ that opens the drawer under 768px. **`#sidebar-backdrop` is deliberately not used**: the lifted sheet styles it in its mobile block (`style.css:4693`) and then retires it at top level with `#sidebar-backdrop { display: none !important }`, so borrowing it would mean answering an `!important` that says the element should not exist — and its `z-index: 390` was chosen against a sidebar at `400`, where Minerva's drawer is at `55`. Minerva's own `#minerva-sidebar-backdrop` sits at `50` and is lit by a sibling selector off `.sidebar.hidden`, so it holds no state of its own |
| `.chat-container`, `.chat-history`, `.chat-meta` | Chat pane |
| `.msg`, `.msg-user`, `.msg-ai`, `.msg .role`, `.msg .body`, `.msg-footer` | Message bubbles. **Every Markdown rule is keyed on `.msg`, none on `.msg-ai`**: the Memory viewer wears `msg` alone for the typography, because `.msg-ai` adds only a bubble — border, 18px radius, `overflow: hidden`, `width: 85%` — and with the padding zeroed that radius clipped the file's first line |
| `.msg-actions`, `.msg-action-btn`, `.footer-copy-btn` | Edit, in the footer of the owner's messages |
| `.chat-input-bar`, `.chat-input-top`, `.chat-input-bottom` | Composer |
| `.agent-thread`(`.streaming`/`.has-top`/`.has-bottom`), `.agent-thread-node`(`.running`/`.error`/`.open`), `.agent-thread-dot`, `.agent-thread-header`, `.agent-thread-icon`, `.agent-thread-tool`, `.agent-thread-status`, `.agent-thread-chevron`, `.agent-thread-wave`, `.agent-thread-elapsed`, `.agent-thread-content`, `.agent-thread-cmd` | Tool timeline |
| `.agent-tool-output` | Collapsible `<details>` holding tool output |
| `.agent-thinking-dots` | Thinking indicator |
| `.ask-user-card`, `.ask-user-head`, `.ask-user-close`, `.ask-user-question`, `.ask-user-options`, `.ask-user-option`, `.ask-user-option-label`, `.ask-user-option-desc`, `.ask-user-other`, `.ask-user-other-input`, `.ask-user-other-send` | The Question card |
| `.modal-close`, `.styled-prompt-input`, `.confirm-btn`, `.confirm-btn-primary` | Reused by the Question card for its ×, its free-text input and its send button |
| `.theme-grid`, `.theme-swatch`, `.theme-swatch.active`, `.theme-swatch-colors`, `.theme-fd-row`, `.theme-fd-group`, `.theme-fd-label`, `.theme-fd-select` | Appearance: Theme swatches and the Background picker, inside a `.modal` |
| `body.bg-pattern-*`, `#<name>-canvas`, `--bg-effect-color`, `--bg-effect-intensity` | Backgrounds — the CSS half of what `theme.js` draws |
| `.thinking-section`, `.thinking-header`, `.thinking-header-left`, `.thinking-icon`, `.thinking-toggle`, `.thinking-content`, `.thinking-content-inner` | The collapsible panel a thinking block is drawn in |

Still styled and unused: `.swipe-delete-action`, `.swipe-hint`,
`.swipe-hint-arrow` — the mobile swipe-to-delete gesture, which is not wired up
yet.

The file is 1.3 MB (268 KB gzipped) and the overwhelming majority of it styles
Odysseus features Minerva does not have. Prune it with browser CSS coverage
rather than by guessing which rules matter.
