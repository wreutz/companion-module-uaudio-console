# companion-module-uaudio-console

Bitfocus Companion module for Universal Audio **UAD Console** (Apollo interfaces).

- Recall a preset of a single plugin (insert or Unison slot), step to the next / previous preset
- Switch a plugin on / off
- Set, nudge (+/−, Stream Deck+ dials, encoders) and cycle any plugin parameter, e.g. LX480 Pre Delay
- **Hover & turn**: point at any knob in UAD Console and turn an encoder — via the optional
  **UAD Hover & Turn** menu bar app
- **Touch & turn**: tap a parameter on the overview page (or nudge it in Console), turn an encoder
- Ready-made button presets: plugin on/off for every slot of every Apollo, parameter dials,
  selectable button text, gray ⚠ "disabled" while the connection is disabled or UAD Console is offline
- Feedback and variables for presets, on/off state and every parameter's display value
- Several Apollos at once (e.g. an x16D and a Twin); every slot is labelled with its unit
- Overview page inside Companion: every unit, channel, slot, plugin, preset and parameter

Plain JavaScript (ES modules), no TypeScript, no build step. Uses `@companion-module/base` 2.x, so
it needs **Companion 5.x**.

> Unofficial. It uses the UA Mixer Engine's local TCP API (port 4710), the same one UAD Console
> uses. This API is reverse-engineered by the community, undocumented and unsupported by Universal
> Audio, and may change with any UAD software update.

## Install

Companion must run **on the same Mac** as UAD Console.

### From a release

1. Download `uaudio-console-<version>.tgz` from the
   [releases](../../releases) and import it in Companion: *Modules* → *Import module package*.
2. Add a connection *Universal Audio: UAD Console (Apollo)*. The defaults (`127.0.0.1`, port
   `4710`) are right.
3. Optional, for hover & turn: see [Hover & turn](#hover--turn-optional).

### As a developer module (to work on it)

1. Install Node.js 22 (`brew install node@22`, or nodejs.org).
2. Put this folder inside a folder for dev modules, e.g. `~/companion-dev-modules/`, then:
   ```sh
   npm install
   ```
3. Optional — check the connection to the engine from Terminal (read-only):
   ```sh
   npm run probe                 # your Apollos and every loaded plugin
   node tools/probe.js --presets # + each plugin's presets
   node tools/probe.js --params  # + each plugin's parameters (% position, display text)
   node tools/probe.js --watch   # live changes while you click around in Console
   ```
   Once the module runs, the same information is on its overview page inside Companion.
4. Companion launcher → cog → **Developer** → enable developer modules and choose
   `~/companion-dev-modules`. The module appears as **Universal Audio: UAD Console (Apollo)**.
   Companion restarts it whenever you edit a file.

## Using it

See [`companion/HELP.md`](companion/HELP.md) — also shown inside Companion. The quickest start is
the connection's **Presets** tab: on/off buttons for every slot of each unit, dials for every
parameter of loaded plugins, touch & turn and hover & turn. A hand-built page could look like:

| Button | Action | Feedback |
|---|---|---|
| Vocal LA-2A "Lead" | Recall preset `Lead Vocal` on `x16D › MIC 1 › Slot 1` | Preset is active `Lead Vocal` |
| Vocal LA-2A on/off | On/off → Toggle on the same slot | Plugin is on |
| Next preset | Next preset on the same slot | text: `$(uad-console:d0_in0_s1_preset)` |
| LX480 pre delay 20 ms | Parameter set `… Lexicon 480L › Pre Delay` (set 20 ms in Console, press *Learn*) | Parameter value, display text `20 ms` |
| Dial: pre delay | Rotate right: adjust `+1`, rotate left: adjust `-1` | text: `$(uad-console:d1_in0_s2_p_pre_delay)` |

## Hover & turn (optional)

Point the mouse at a knob, fader or send in UAD Console (or tap it on a touchscreen) and turn an
encoder: the control under the pointer moves. Companion can't move the mouse, so this uses a small
macOS menu bar app, **UAD Hover & Turn** (`helper/app`). It performs a short vertical drag on the
control under the pointer for each detent, only when the pointer is over UAD Console, and only
accepts connections from the same Mac (127.0.0.1:47210). The module works fully without it.

**Install from a release:** download `UAD-Hover-and-Turn-<version>-macOS.zip` and move the app to
Applications. Releases are signed with Developer ID and notarized by Apple once the signing secrets
are set up (see [Signing and notarizing](#signing-and-notarizing-the-app)); before that, right-click
→ *Open* the first time.

**Or build it** (needs the Xcode command line tools — Homebrew installs them):

```sh
npm run build-app             # build, sign, copy to /Applications, start
npm run build-app:notarized   # same, signed with Developer ID and notarized by Apple
```

Without an Apple Developer membership, run `npm run signing-cert` once first: a local certificate,
so the Accessibility permission survives rebuilds.

**Then:** allow *UAD Hover & Turn* under System Settings → Privacy & Security → Accessibility,
and switch on *Launch at Login* in its menu (dial icon) or window. The Companion connection finds
the app by itself. Use the preset *Touch & turn → Hover & turn*: rotate = turn, press = fine mode.

Details, settings and troubleshooting (hidden menu bar icon, permission not picked up, …):
[`companion/HELP.md` → Hover & turn](companion/HELP.md#hover--turn-optional).

Alternative without the app: a command-line helper started by Companion (`npm run build-helper`,
connection setting *Hover & turn via → Command-line helper*); the permission then goes to Companion.

## Signing and notarizing the app

With an Apple Developer Program membership, the menu bar app is signed with your **Developer ID**
and **notarized** by Apple: it opens without Gatekeeper warnings on any Mac, and macOS keeps its
Accessibility permission across updates (the permission is tied to your Team ID). `build-app.sh`
picks a Developer ID certificate automatically when one is in your keychain.

**Once, on your Mac:**

1. **Developer ID certificate:** Xcode → Settings → Accounts → add your Apple ID → select the team
   → *Manage Certificates…* → **+** → **Developer ID Application**. Check it is there:
   ```sh
   security find-identity -v -p codesigning   # shows "Developer ID Application: Your Name (TEAMID)"
   ```
2. **Notary credentials:** create an app-specific password at [appleid.apple.com](https://appleid.apple.com)
   (Sign-In and Security → App-Specific Passwords). Your Team ID is on
   [developer.apple.com/account](https://developer.apple.com/account) → Membership details. Then:
   ```sh
   xcrun notarytool store-credentials uad-hover-notary --apple-id you@example.com --team-id TEAMID
   ```
   (asks for the app-specific password and stores it in your keychain)
3. **Build:**
   ```sh
   npm run build-app:notarized
   ```
   Signs with hardened runtime, sends the app to Apple (usually 1–5 minutes), staples the ticket,
   installs it. If Apple rejects it, the script prints Apple's log.
4. The signature changed, so allow the app **once more** under Privacy & Security → Accessibility
   (remove the old entry with **−** first). From now on the permission survives rebuilds.
5. Check it:
   ```sh
   spctl --assess --type execute -vv "/Applications/UAD Hover & Turn.app"   # source=Notarized Developer ID
   ```

The local certificate from `npm run signing-cert` isn't needed any more; you can delete
*UAD Hover Turn Local Signing* in Keychain Access.

**Signed releases from GitHub Actions:** add these repository secrets (Settings → Secrets and
variables → Actions). Without them, releases are built ad-hoc as before.

| Secret | Value |
|---|---|
| `DEVELOPER_ID_P12` | Keychain Access → My Certificates → *Developer ID Application: …* → right-click → Export (.p12, with a password), then `base64 -i DeveloperID.p12 \| pbcopy` |
| `DEVELOPER_ID_P12_PASSWORD` | the password you set when exporting |
| `NOTARY_API_KEY` | App Store Connect → Users and Access → Integrations → App Store Connect API → Team Keys → **+** (access: Developer) → download the `.p8` (only possible once), then `base64 -i AuthKey_XXXX.p8 \| pbcopy` |
| `NOTARY_KEY_ID` | the key's ID from that page |
| `NOTARY_ISSUER` | the *Issuer ID* shown above the keys |

Delete the exported `.p12` and `.p8` files afterwards (`.gitignore` keeps them out of git anyway).

## How it works

```
src/
  main.js        instance: connection, discovery, live state, commands, touch & turn, hover
  ua-client.js   TCP client for the UA Mixer Engine: NUL-framed JSON, get / set / subscribe
  discovery.js   walks /devices → inputs / auxs → insert slots + Unison slot
  catalog.js     plugin catalog (/plugins/*) → preset lists
  params.js      plugin parameters: discovery, value parsing, steps
  hover.js       hover & turn: client for the menu bar app, or spawns the command-line helper
  overview.js    overview web page (/instance/<label>/), settings text, log output
  presets.js     button presets (templates + per-slot / per-parameter groups), text formats
  styles.js      shared button styles (disabled look)
  actions.js, feedbacks.js, variables.js, config.js, util.js, upgrades.js
helper/
  app/           UAD Hover & Turn menu bar app (Swift: AppKit + Network), icon
  build-app.sh   builds, signs, notarizes (--notarize), installs (--install); ARCHS="arm64 x86_64" = universal
  make-signing-cert.sh   local code-signing certificate (npm run signing-cert)
  uad-touch-helper.swift command-line alternative
tools/probe.js   read-only command line check
test/            mock engine + tests (npm test, no Apollo or Companion needed)
scripts/         check-version.mjs (tag / package.json / manifest in sync)
.github/         workflows: test on push, release on version tags
```

Engine paths used:

| What | Path |
|---|---|
| Insert slot | `/devices/D/inputs/I/effects/S` (and `/devices/D/auxs/A/effects/S`) |
| Unison slot | `/devices/D/inputs/I/preamps/0/effects/0` |
| Loaded plugin | `<slot>/EffectName` |
| Current preset | `<slot>/Preset` (write a name to recall it) |
| On / off | `<slot>/Power` |
| Preset list | `/plugins/P/Preset` → `values` (folder tree) |
| Parameter | `<slot>/parameters/N`: `Name`, `NormalizedValue` (0–1, written), `StringValue` (display, read-only), `StepValue` (switch labels) |

The module subscribes to `EffectName` on every slot and to `Preset`, `Power` and the parameters of
slots that hold a plugin, so feedback follows changes made in Console immediately.

Known limits:

- Only single-plugin presets. Channel-strip presets and Console sessions are not exposed by this API.
- Parameter edits after recalling a preset don't change the reported preset name.
- Parameters can only be set as a 0–1 position. The mapping to ms/dB/Hz is plugin-specific and
  often non-linear, so use *Learn* (or the probe's `--params` output) to find the position.
- Switch values are written as evenly spaced positions (step i of n = i/(n−1)), which matches what
  the engine reports. If a particular switch lands on the wrong value, use the % form instead.
- Parameter nodes appear a moment after a plugin is loaded; the module waits up to 8 s for them.
- The engine accepts any write, even to read-only properties, so the module only ever writes
  `Preset`, `Power` and parameter `NormalizedValue` on slots that hold a plugin.
- The engine has no authentication. Don't forward port 4710 to a network.

## Development

```sh
npm test               # whole module against a mock engine, plus unit tests
npm run check-version  # package.json and companion/manifest.json carry the same version
npm run package        # Companion package .tgz (needs npm install)
npm run format         # prettier
```

`CLAUDE.md` has the background for working on the code: architecture, engine facts, conventions
and the pitfalls found so far.

**CI** (`.github/workflows/test.yml`): on every push and pull request — tests, version check,
package build, and a macOS build of the menu bar app and the command-line helper.

**Releasing** (`.github/workflows/release.yml`):

1. Set the same version in `package.json` and `companion/manifest.json`.
2. Add a `## <version> — <date>` section to `CHANGELOG.md` (it becomes the release notes).
3. Commit, then tag and push:
   ```sh
   git tag v0.8.0 && git push origin v0.8.0
   ```

The workflow checks that the tag matches both versions, runs the tests, and publishes a GitHub
release with the Companion package and the universal macOS app (signed and notarized when the
signing secrets are set). Versions with a suffix
(`0.9.0-beta.1`) become pre-releases.

Before the first release, fill in `repository` and `bugs` in `companion/manifest.json` with the
GitHub URLs.

Credits: protocol knowledge from
[raduvarga/UA-Midi-Control](https://github.com/raduvarga/UA-Midi-Control) and
[fomoPhil/uad-console-mcp](https://github.com/fomoPhil/uad-console-mcp) (both MIT).

License: MIT
