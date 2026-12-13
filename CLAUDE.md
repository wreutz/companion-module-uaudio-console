# CLAUDE.md — working on companion-module-uaudio-console

Context for whoever (human or Claude) picks this up next. Read this before changing code.
User-facing docs are `README.md` and `companion/HELP.md`; history is `CHANGELOG.md`.

## What this is

A Bitfocus Companion **5.x** connection module (`@companion-module/base` **2.x**) that controls
Universal Audio's **UAD Console** through the UA Mixer Engine's undocumented local TCP API
(127.0.0.1:4710). Plus an optional macOS menu bar app, **UAD Hover & Turn** (`helper/app`), that turns
the control under the mouse pointer for encoders.

Owner's setup (drives priorities): Apple Silicon MacBook (notch), recent macOS (SDK 27), Apollo
**x16D + Apollo Twin** cascade, Stream Deck–style buttons, an **Intech EN16** encoder surface (its
own Companion surface module, separate repo), sometimes a touchscreen.

## Ground rules

- **JavaScript only** (ES modules), no TypeScript for now, no build step for the module itself.
- Node **22** (Companion runs modules on its bundled node22; `manifest.json` runtime `node22`).
- The engine accepts writes even to read-only properties. Only ever write `Preset`, `Power` and
  parameter `NormalizedValue`, and only on slots that hold a plugin.
- Hover & turn is **optional**: the module must run quietly without the app/helper (no warnings at
  start; one info hint per session when a hover action is used).
- Every preset ends with Companion's `internal:checkExpression` (gray, ⚠, "disabled", style from
  `src/styles.js`) on `$(<label>:connected) != true` (hover & turn preset: `$(<label>:running) != true`).
  Our variables are undefined while the connection is disabled and the module isn't running, so this
  catches "disabled" and (for `connected`) "UAD Console unreachable". Built by `disabledFeedback()` in
  `src/presets.js`; `test/instance.test.js` enforces it. The owner chose this pattern (also used in
  their SQ module) over a module-side feedback, which can't run while disabled — don't re-add one.
  `internal:connection_<label>_status` can NOT be used in presets: see the prefix rewrite below.
- Keep `package.json` and `companion/manifest.json` versions equal (`npm run check-version`); add a
  `CHANGELOG.md` section per version (the release workflow uses it as release notes).
- When behaviour changes, update `companion/HELP.md` (shown in Companion) and `README.md`.
- Shell scripts in `helper/` must stay **plain ASCII** and use `${VAR}` braces: macOS bash 3.2 read
  `$ARCH…` (Unicode ellipsis) as part of the variable name and failed under `set -u`.

## Layout

```
src/main.js        Instance: engine connection, discovery, live state, all commands,
                   touch & turn (focus), hover & turn (startHover/hoverTurn)
src/ua-client.js   Engine TCP client (NUL-terminated JSON frames, get/set/subscribe, reconnect)
src/discovery.js   Finds devices, channels, slots (inserts + Unison); slot ids d0:in3:s1 / d0:in0:unison / d0:aux1:s0
src/catalog.js     /plugins/* index → preset lists (folder tree flattened to Folder/Name paths)
src/params.js      Parameter discovery (waits up to 8 s for nodes after a plugin load), value parsing
src/hover.js       HoverAppClient (TCP to the menu bar app) and HoverHelper (spawns CLI helper)
src/overview.js    Overview web page served by Companion at /instance/<label>/ (+ /data.json, /refresh, /presets.json, /focus)
src/presets.js     Template presets + structure; renderFormat() for button texts
src/feedbacks.js   incl. value feedbacks slot_text/param_text/focus_text that render button text
src/styles.js      Shared styles (DISABLED_STYLE for the connection-disabled preset look)
helper/app/        Swift menu bar app (main.swift, Info.plist, icon/), built by helper/build-app.sh
helper/make-signing-cert.sh   Local code-signing identity so TCC (Accessibility) survives rebuilds
helper/uad-touch-helper.swift Command-line alternative (stdin/stdout, spawned by the module)
tools/probe.js     Read-only CLI to inspect a real engine
test/              mock-engine.js, unit tests, end-to-end tests; support/ = stand-ins (see Testing)
```

## UA Mixer Engine facts (reverse-engineered, verified against a captured real tree)

- Commands: `get <path>`, `set <path>/value <json>`, `subscribe <path>`, `unsubscribe <path>`, each
  terminated by `\0`. Replies are JSON `{path, data}` or `{path, error}`, also `\0`-terminated.
  No request ids: replies are matched by path. Subscriptions push `<path>/value` on every change and
  once right after subscribing (the current value — **not** a change).
- Slots: `/devices/D/inputs/I/effects/S`, Unison `…/preamps/0/effects/0`, aux `/devices/D/auxs/A/effects/S`.
  Engine lists up to 8 insert slots per channel (more than Console shows); numbering starts at 0.
- Slot properties: `EffectName`, `Preset` (write a name to recall), `Power`.
- Parameters: `<slot>/parameters/N` with `Name`, `NormalizedValue` (0–1, the only writable value),
  `StringValue` (display text, read-only), `StepValue.values` for switches. Nodes appear ~1 s after a
  plugin load. Mapping 0–1 → ms/dB/Hz is plugin-specific (hence *Learn*).
- No "selected/focused knob" and no "editor window open" state exists in the engine — that's why
  touch & turn infers focus from value changes and hover & turn uses the mouse pointer.
- Root has `Sleep`; Console pings it. Only one engine client is needed; Console can stay closed.

## Companion 5 / module-base 2.x facts learned

- `isVisible` functions are gone: use `isVisibleExpression: "$(options:x) == 'y'"` in config fields.
- Static text in config fields is Markdown. `getConfigFields()` is re-read when settings open/save.
- Options can be expressions in presets: `{ isExpression: true, value: '$(local:slot)' }`. Options
  that receive expression values need `allowInvalidValues: true` (dropdowns) or they are skipped.
- Template presets: a preset with `localVariables` (simple + feedback-driven) and a structure group
  `{ type: 'template', presetId, templateVariableName, templateValues }`. Local variables of type
  `feedback` take a **value** feedback; type `expression` is not supported by the host.
- Button text: real newlines (`\n` in the JS string) — a literal backslash-n is printed as is.
  Our own format strings use the token `\n`, converted in `renderFormat()`.
- Rotary steps in presets: `rotate_left` / `rotate_right`. Surfaces report turns via the surface API
  (`rotateById(id, signed)`, or `rotateLeftById`/`rotateRightById` which use the magnitude only).
- Module presets may reference a few Companion internals (module API ≥ 2.1): actions
  `internal:wait/customLog/abortButton/localVariableSet`, feedbacks `internal:checkExpression/
  buttonPushed/buttonCurrentStep`, plus logic building blocks. Others are dropped by the host.
  Not allowed (dropped by the host): e.g. `instance_custom_state` ("Connection: When matches
  specified status") — the owner asked for it; use the expression pattern instead.
- **Variable prefixes in presets are rewritten:** on import Companion replaces the prefix of every
  `$(prefix:var)` in variable/expression fields with the connection's real label — all prefixes
  except `local:` and `this:`. So `$(internal:…)` can't be referenced from presets (it becomes
  `$(<label>:…)`), and any prefix works for our own variables. Renames are rewritten too.
- A rename reaches the module as `configUpdated()` with the new `this.label` (presets are rebuilt).
- `handleHttpRequest(request)`: Companion mounts it at `/instance/<label>/`; `request.path` is
  relative, `request.baseUrl` is the mount point (use it for links/fetch in served pages).
- `companion-module-build` (from `@companion-module/tools`) sets the packaged manifest version from
  `package.json` and writes `uaudio-console-<version>.tgz`.

## Touch & turn (src/main.js)

Focus = last parameter changed *outside* Companion. Rules that took debugging:
own writes are remembered for 2 s (`recentWrites`) so their echoes don't move the focus; changes are
collected for 150 ms and ignored if more than 2 parameters changed (preset recall/A-B compare);
changes within 600 ms after a real preset change are ignored; the first push after subscribing to
`Preset` must not count as a change (`presetKnown`); hover & turn gestures update the display even
while the focus is locked.

## Hover & turn app (helper/app/main.swift)

- Line protocol on 127.0.0.1:47210 (bound to loopback): `config {json}`, `turn <steps> [fine]`,
  `release`, `where`, `ping`; replies are JSON lines (`ready`/`pong` with `trusted`/`enabled`,
  `grab`, `blocked`, `error`). Same commands as the CLI helper (which takes settings as argv).
- A turn = mouse down at the pointer, vertical drag (up = increase), mouse up after 300 ms idle,
  pointer warped back. Only if the topmost window under the pointer belongs to an app matching the
  allow regex (default `UAD Console|com\.uaudio`). Long turns re-grab before 250 px of travel.
- Gotchas hit so far: a global func named `release()` clashed with `NSObject.release()` inside the
  delegate → renamed `releaseDrag()` (avoid NSObject method names for globals); the menu bar icon can
  be hidden behind the notch → the app also has a window (first start, reopen, menu item); TCC
  permission is tied to the code signature → ad-hoc builds lose it on every rebuild → stable local
  identity via `npm run signing-cert`, plus a Relaunch command and `CGPreflightPostEventAccess()`.
- Launch at Login: `SMAppService.mainApp` (macOS 13+), LaunchAgent plist on 11/12.
- Signing (helper/build-app.sh): `$CODESIGN_IDENTITY` > Developer ID Application > local cert >
  Apple Development > ad-hoc. Developer ID adds `--options runtime --timestamp` (needed for
  notarization; no entitlements needed). `--notarize` uses `notarytool` with keychain profile
  `uad-hover-notary` (or `$NOTARY_KEY_PATH/$NOTARY_KEY_ID/$NOTARY_ISSUER` in CI), then staples.
  The owner has an Apple Developer membership (since Dec 2026). Changing the signing identity resets
  the TCC permission once. Release workflow: secrets `DEVELOPER_ID_P12`, `DEVELOPER_ID_P12_PASSWORD`,
  `NOTARY_API_KEY` (base64 .p8), `NOTARY_KEY_ID`, `NOTARY_ISSUER`; without them it builds ad-hoc.
  Bundle id `local.companion.uad-hover-turn` — changing it also resets the permission and login item.
- Swift can't be compiled in a Linux sandbox; CI's `macos-app` job is the compile check.

## Testing

`npm test` = `node --import ./test/support/register.mjs --test test/*.test.js`.

- `register.mjs` uses `module.registerHooks` to replace `@companion-module/base` with
  `test/support/base-stub.js` (the real InstanceBase needs Companion's IPC). The stub records
  definitions, variables, feedback checks, status and logs on the instance.
- `test/mock-engine.js` is a TCP engine with `sampleTree()` (two units) and helpers to change
  values "from Console" (`engine.change`), drop clients, add parameters.
- `test/support/helpers.js`: `until()` polling (variables/feedbacks are batched ~25 ms), and
  `createFakeHoverApp()`; `fake-helper.mjs` stands in for the CLI helper.
- Hover tests set `UAD_HOVER_ALLOW_ANY_OS=1` so the stand-ins run off macOS.

## Verified vs. not yet verified on real hardware

Confirmed by the owner on the real setup: engine connection, hover & turn via the menu bar app with
the EN16 (both directions, parameter name/value on the button), app build + signing flow, icon.
Tested only against the mock engine / captured tree so far: preset recall and stepping, parameter
set/adjust, button presets on Companion 5, the overview page, touch & turn by nudging.
Not verified at all: folder preset recall format (setting *Presets inside folders are sent as*), switch
parameters written as i/(n−1), touchscreen behaviour, the universal (x86_64) app slice, the release
workflow itself (first tag will tell), Developer ID signing/notarization on the owner's Mac and in CI, `npm run package` (couldn't reach npm from the sandbox).

## Ideas not done yet

TypeScript migration (owner said "not yet"); channel strip / Console session control if the engine
ever exposes it; scroll-wheel events as an alternative to drags for plugins that don't drag well;
a `package-lock.json` (generate on the Mac and commit; CI then uses `npm ci` automatically).
