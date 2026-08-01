# Blue Horizon UI redesign

## Purpose

Refresh every learner-facing LexiViet surface—the dashboard and the capture
popup—into a modern, calm, blue-and-white experience. The design should make
today's study work feel approachable while preserving the fast collection and
review workflows that already exist.

The selected direction is **Blue Horizon**: an airy, sky-and-water-inspired
interface with soft blue gradients, white content surfaces, generous spacing,
and restrained organic curves. Nature is an atmosphere, not a theme layer:
there are no decorative illustrations, mascots, or game mechanics.

## Scope

- Restyle and restructure the dashboard shell, Collection, Review, Statistics,
  Settings, and capture popup.
- Define one shared visual token system used by the dashboard and popup.
- Improve content grouping, hierarchy, empty states, action prominence, and
  responsive behavior without changing any existing feature or data model.
- Retain all current functionality: collection filtering and editing, local
  dictionary import/lookup, pronunciation, cloze editing, review grading,
  statistics, optional translation and AI enrichment, and API settings.

## Non-goals

- New capture, review, dictionary, translation, AI, backup, or sync behavior.
- New network calls, host permissions, storage keys, runtime dependencies, or
  changes to any existing request payload or response shape.
- Vietnamese localization. Visible application copy remains English.
- Dark mode. The first redesign establishes a coherent light theme only.
- Decorative visual assets, large illustrations, or any image download.

## Recorded decisions and limits

- The chosen direction is Blue Horizon, not Riverstone Library or Tide Garden.
- Blue and white are the dominant colors. The only semantic accent outside the
  blue scale is a muted green for success; errors remain red.
- The dashboard keeps its four areas: Collection, Review, Statistics, and
  Settings. No new overview tab is added.
- Collection remains the initial tab. The daily workload is visible in the
  header as a compact review pill, not as a new dashboard screen.
- The popup is included and mirrors the dashboard's visual system, but remains
  compact and capture-focused.
- No user content is moved, transformed, or reinterpreted by the redesign.

## Visual system

### Palette

Use named CSS custom properties so shared semantic roles do not drift between
the dashboard and popup. Exact values may be tuned during implementation while
maintaining WCAG AA contrast for normal text and interactive controls.

| Role | Initial value | Use |
| --- | --- | --- |
| `--sky-950` | `#0b4f7d` | Header depth, strong text, pressed primary |
| `--sky-700` | `#1478c5` | Primary buttons, active navigation, chart marks |
| `--sky-500` | `#45afe1` | Header gradient, active highlights |
| `--sky-100` | `#e3f4ff` | Selected rows, soft emphasis |
| `--mist-50` | `#f6fbff` | Page background |
| `--surface` | `#ffffff` | Cards, inputs, popup body |
| `--ink` | `#173b5b` | Main text |
| `--muted` | `#607992` | Secondary text and metadata |
| `--success` | `#27775c` | Confirmed local action feedback |
| `--danger` | `#b4232b` | Error feedback |

The dashboard header has a subtle `--sky-950` to `--sky-500` gradient with one
low-opacity cloud or horizon curve. All data and interactive surfaces remain
opaque white or mist blue, so content never sits directly on a gradient.

### Typography and spacing

Keep the current fast, system-first font stack. Establish a clearer scale:
product name and primary screen titles use the largest size; entry titles and
review prompts are the next level; labels and metadata are compact but
legible. Use a four-pixel spacing scale with more vertical breathing room
between major sections than within a control group. Rounded corners are soft
(8–16 px) and shadows are low-opacity blue-gray, reserved for raised cards.

### Interaction language

Primary actions use filled sky-blue buttons. Secondary and destructive actions
are outlined or low-emphasis text buttons when safe. Selected states use a
mist-blue surface plus a non-color cue such as a left rule, underline, or
weight change. Existing keyboard focus remains clearly visible with a thick
sky-blue ring.

## Application shell

The dashboard shell becomes a two-level hierarchy:

1. A Blue Horizon header contains the LexiViet mark, a short contextual line,
   and a compact `n to review` pill when review data is available. It is a
   visual orientation aid, not a new review control.
2. A white navigation strip presents the existing four tab labels with small,
   optional inline icons. The selected tab receives a sky-blue underline and
   strong text. The tablist remains semantic and keyboard accessible.

The header may read the existing review queue through its current runtime
message solely to display the queue's `dueCount`. This is a read-only UI
request; it writes nothing, triggers no network request, and must gracefully
fall back to omitting the pill when the response is unavailable.

On narrow screens, the header stacks its text and review pill and the tabs
remain horizontally readable without reducing targets below their current
usable size. Dashboard content stays within the existing maximum-width
container and collapses two-column layouts to one column.

## Screen designs

### Collection

Collection stays a two-pane workspace on desktop because comparing a list of
captured entries with a selected entry is the main high-frequency workflow.

- Place the search field directly below the shell, full-width and visually
  dominant. Its existing search behavior is unchanged.
- Convert type, status, and tag controls into a compact filter row. On narrow
  screens they stack cleanly as conventional labeled selects; they do not become
  custom, inaccessible widgets.
- Move dictionary management into a dedicated compact surface between filters
  and collection content, visually quieter when an imported dictionary is
  already healthy. It remains expanded and its controls and confirmation
  behavior are unchanged.
- Use compact entry rows with entry text first, then type, status, and a useful
  source/tag detail. Selection is signalled by a mist-blue fill and blue left
  rule rather than a large filled button.
- Organize the selected-entry pane into visibly separated sections: Source,
  Vietnamese, Dictionary details, Notes, Tags, and sentence-only Clozes.
  Existing explicit enrichment, look-up, pronunciation, archive, and save
  actions remain explicit learner clicks.

### Review

Review becomes a centered, distraction-free study surface with a maximum
comfortable reading width. The screen presents the existing card-type filter
and queue counts in a quiet utility row; a slim progress cue supplies context
without introducing new review data.

- The prompt is the largest text on the screen.
- `Show answer` is the only high-emphasis control before reveal.
- After reveal, source context, note, dictionary controls, and saved
  enrichments appear in a predictable reading order.
- `Again`, `Hard`, `Good`, and `Easy` stay their current grades and payloads.
  They receive consistent widths and clear labels, with emphasis increasing
  subtly rather than relying only on hue.
- The exhausted state is a calm white panel with the next due time and no
  misleading celebration or invented progress value.

### Statistics

Statistics becomes a legible learning overview, retaining all of the current
numbers and controls.

- Put due now, next-seven-days workload, pass rate, and streak in a compact,
  responsive metric row.
- Render the existing forecast and review history with the blue scale and clear
  textual labels/tooltips. A bar can never be the only carrier of a count.
- Group word and cloze state totals in matching surfaces with unambiguous
  headings.
- Keep the daily new-card limit in a separate Settings-style panel at the
  bottom so an operational control does not compete with learning insight.

### Settings

Settings uses two clear white surfaces: AI provider and API key. Provider,
model, permission explanation, key status, save, and removal controls retain
their exact current behavior and wording where it communicates security.
Warnings about local unencrypted storage stay visible; the redesign must never
hide the informed-consent message in a tooltip or collapsed disclosure.

### Capture popup

The popup uses the same Blue Horizon gradient in a compact top band containing
the LexiViet name and a short capture instruction. Its white body gives the two
capture actions equal, generous targets:

- `Save word` is the primary sky-blue action.
- `Save sentence` is a complementary outlined or mist-blue action of equal
  prominence; it must not look unavailable or secondary in capability.
- `Open dashboard` is a low-emphasis link-style action.
- The existing status text stays in the bottom region with semantic success or
  error color plus icon/text, and must work without any visual asset.

The popup preserves its 18rem minimum width, fast loading, and small footprint.

## Component and styling boundaries

The redesign is presentational. `DashboardApp`, the four dashboard views, the
dictionary and enrichment panels, and `PopupApp` may gain small presentational
wrappers and semantic class names, but they must keep their current request
messages, local state, and feature ownership.

Split styling by surface only if it makes the existing stylesheet easier to
maintain: one shared token/base stylesheet plus focused dashboard and popup
styles is acceptable. Do not introduce a CSS framework, icon package, chart
package, or a new runtime dependency. Inline SVG icons are permitted only when
decorative or supplied with accessible text equivalents; no icon can be the
sole label for a user action.

## Data flow and security preservation

This work must not alter persistence or network behavior.

- UI continues to use runtime messages for persisted changes; it must not
  import the entry store or access `chrome.storage.local`.
- `entry.text` remains immutable, and existing `patchEntry` behavior remains
  the only source of `updatedAt` writes.
- Dictionary, translation, AI, source text, and API-key behavior remain as
  designed. In particular, the API key is never rendered or returned.
- Permission requests remain explicit button-gesture flows. No visual state may
  accidentally initiate a fetch, enrichment, lookup, or pronunciation request.
- Imported and generated content continues to render strictly as React text
  nodes; the redesign adds no Markdown, linkification, HTML rendering, or
  external navigation for that content.

## States and accessibility

- Empty, loading, success, and error states are visually distinct and retain
  their current `role="status"` and `role="alert"` semantics.
- Buttons, selects, file inputs, and tabs remain native controls with their
  existing accessible labels.
- Keyboard tab order follows visual reading order. Tabs retain their current
  `tablist`, `tab`, and `tabpanel` roles and work through normal keyboard
  tabbing and activation.
- Body text, metadata, buttons, focus outlines, and disabled states meet WCAG
  AA contrast. Color never conveys state without text, position, or shape.
- The responsive breakpoint preserves usable touch targets and changes layout,
  not feature access.

## Verification and acceptance

Automated checks remain mandatory:

```bash
npm run typecheck
npm run test:run
npm run build
```

Add or update component tests for the redesigned dashboard shell, current tab
semantics, selected collection entry state, review reveal/grade controls,
settings security copy, and popup actions. Keep plain DOM assertions because
`@testing-library/jest-dom` remains intentionally absent.

Manual acceptance requires desktop and narrow-width checks for every tab and
the popup, keyboard-only tab navigation, visible focus, the zero-entry and
zero-due states, a populated entry detail, and an error/success notice. It also
requires confirming that dictionary import, review grading, optional permission
prompts, and explicit enrichment still use their existing flows.
