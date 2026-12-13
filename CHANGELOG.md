# Changelog

The release workflow uses the section of the tagged version as release notes, so keep the heading
format `## <version> — <date>`.

## 0.8.0 — 2026-12-04

- All presets turn gray with ⚠ "disabled" while the connection is disabled in Companion or UAD
  Console is unreachable (hover & turn: only while disabled), via Companion's internal expression
  feedback on the module's `connected` / new `running` variables.
- Diagnostics for hover & turn: variable `hover_last_turn` (+1 / −1) and the direction and distance
  of the last turn in the menu bar app.
- Tests now run the whole module against a mock engine (`npm test`), including hover & turn with
  stand-ins for the app and the command-line helper.
- GitHub Actions: tests on every push, releases from version tags (Companion package + universal
  macOS app), version check between tag, `package.json` and `companion/manifest.json`.
- Universal (Apple Silicon + Intel) builds of the menu bar app: `ARCHS="arm64 x86_64"`.
- Developer ID signing and notarization for the menu bar app: picked automatically when a Developer
  ID certificate is in the keychain, `npm run build-app:notarized` locally, and in the release
  workflow when the signing secrets are set (hardened runtime, notarized, stapled).

## 0.7.0 — 2026-12-04

- **UAD Hover & Turn** menu bar app (`helper/app`): runs on its own, Launch at Login, window with
  the same controls, own Accessibility permission, app icon. The module connects on 127.0.0.1:47210.
- `npm run signing-cert`: local signing certificate, so the permission survives rebuilds.
- Relaunch command for when macOS reports a new permission only after a restart.

## 0.6.0 — 2026-11-30

- Hover & turn via a command-line helper: turn the control under the mouse pointer.
- Tap a parameter on the overview page to select it for touch & turn.
- The module runs quietly without the helper.

## 0.5.0 — 2026-11-30

- Touch & turn: moving a knob in Console selects it for an encoder; lock, select, plugin on/off.

## 0.4.0 — 2026-11-05

- Overview page served by Companion (`/instance/<label>/`), overview in the connection settings and
  as log output.

## 0.3.0 — 2026-11-03

- Button presets: on/off for every slot of every unit, parameter dials, value buttons, text styles.

## 0.2.0 — 2026-11-03

- Plugin parameters: set, adjust, step switches, value feedback, variables.

## 0.1.0 — 2026-11-02

- First version: plugin preset recall and stepping, plugin on/off, feedback and variables, both
  Apollos, read-only probe tool.
