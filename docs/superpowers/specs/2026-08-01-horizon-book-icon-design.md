# Horizon Book application icon

## Purpose

Give LexiViet a distinctive, compact application mark that feels native to the
Blue Horizon visual system and identifies the extension consistently in Chrome
and its own learner-facing surfaces.

## Scope

- Create one editable, vector source for the selected **Horizon Book** mark.
- Produce committed PNG derivatives at 16, 32, 48, and 128 pixels for Chrome.
- Declare those variants for the extension package and toolbar action.
- Use the 32-pixel variant as the favicon for the dashboard and capture popup.
- Place the mark next to the visible `LexiViet` wordmark in the dashboard and
  popup headers.
- Add automated checks for the declared icon mapping and the committed assets.

## Non-goals

- No new capture, review, dictionary, translation, AI, storage, or network
  behavior.
- No change to permissions, commands, context-menu titles, or menu behavior.
- No third-party icon library, runtime dependency, remote image, or generated
  bitmap asset.
- No dark-mode-specific icon variant in this light-theme phase.

## Selected visual direction

The icon is a sky-blue rounded square containing a white open book and a rising
white sun. Two restrained aqua page lines remain visible at larger sizes. The
open book represents captured reading context; the horizon represents learning
progress and connects directly to the existing Blue Horizon palette.

The mark must retain its silhouette at 16 pixels. Its background is a solid
blue tile, rather than transparent artwork, so it remains legible in Chrome's
light and dark toolbar treatments without a separate theme asset.

## Asset architecture

`public/icon/lexiviet.svg` is the hand-authored source of truth. It uses only
shapes and paths; it includes no font, external resource, embedded raster, or
text. A small committed build script converts that exact source into:

| File | Consumer |
| --- | --- |
| `public/icon/16.png` | compact package and toolbar appearances |
| `public/icon/32.png` | toolbar, favicon, and standard package appearance |
| `public/icon/48.png` | Chrome extension-management appearance |
| `public/icon/128.png` | Chrome extension-management and install appearance |

The project will use an already available image-conversion capability rather
than adding a production dependency. The generated PNGs are committed because
Chrome manifest icons are stable build inputs, while the SVG remains editable.

## Chrome integration

`wxt.config.ts` declares an exact mapping for both `manifest.icons` and
`manifest.action.default_icon`, using the four generated PNG paths. Keeping
both fields explicit prevents toolbar and package identity from drifting.

Chrome's `contextMenus` API does not expose an icon field for individual menu
items. The existing Save word or phrase and Save sentence commands remain
unchanged; Chrome associates them with the extension's declared identity where
the browser UI chooses to show it. No unsupported per-item icon emulation is
added.

The dashboard and popup HTML documents each declare `/icon/32.png` as their
favicon. The dashboard and popup headers render the same local 32-pixel asset
before the visible `LexiViet` heading. The image has empty alternative text
because the adjacent, visible wordmark supplies the accessible name. It must
not become an interactive control or alter the existing header landmarks.

## Testing and verification

- Extend the WXT configuration tests to assert the complete package and action
  icon mappings, while retaining all permission and optional-host assertions.
- Add a focused asset test that verifies the SVG source and all four PNGs exist
  under `public/icon/` with the intended dimensions.
- Build the extension and inspect its generated manifest and package output to
  confirm every declared path is emitted.
- Run `npm run typecheck`, `npm run test:run`, and `npm run build` before
  handoff.

## Acceptance criteria

1. Chrome receives one coherent Horizon Book icon set for extension metadata
   and the toolbar action at 16, 32, 48, and 128 pixels.
2. Dashboard and popup browser tabs use the matching favicon, and both headers
   show the decorative mark beside the `LexiViet` wordmark.
3. All existing context-menu commands and extension permissions are unchanged.
4. Automated checks validate the icon declarations and local assets.
5. The required typecheck, test, and production build all pass.
