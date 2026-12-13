## Universal Audio: UAD Console (Apollo)

Recall plugin presets and switch plugins on/off in UAD Console, with live feedback.

**Unofficial.** This talks to the UA Mixer Engine (the background process behind UAD Console) over
its local TCP API on port 4710. Universal Audio does not document or support this API, and an UAD
software update can change it.

### Requirements

- Companion runs **on the same Mac** as UAD Console. The engine only listens on this computer.
- UAD Console has been started once since boot (the engine keeps running after you quit Console).
- Several Apollos (cascade, or an x16D next to a Twin) all show up; each slot is labelled with its unit.

### Finding slots, plugins and parameters

- **Overview page:** open the connection's settings and click *Open the overview page*, or browse to
  `http://<companion>:8000/instance/<connection label>/`. It lists every unit, channel and slot
  with plugin, preset, on/off and all parameters, plus the preset list of each plugin. Click an id to
  copy it. *Refresh* re-reads the engine; *live* updates every 2 seconds.
- **Connection settings:** the top of the settings shows the loaded plugins with their slot ids
  (updated whenever you open or save the settings).
- **Action "Write overview to log":** the same list in the connection log.
- When adding a button you usually don't need any of this: the slot and parameter dropdowns already
  show channel, slot and plugin name, e.g. `MIC 1 › Slot 1 — LA-2A › Peak Reduction`.

### Slots

A slot is one plugin position on one channel, for example `Apollo Twin X › MIC 1 › Slot 1 — LA-2A`.

- `Unison` is the Unison preamp slot of a mic input.
- `Slot N` is the insert position as numbered by the engine (N starts at 0).
- By default only slots that hold a plugin are listed. Untick
  *Only list slots that currently hold a plugin* in the connection settings to see all of them.
- Behind the label every slot has a fixed id like `d0:in3:s1` (device 0, input 3, slot 1),
  `d1:in0:unison` or `d0:aux1:s0`. You can type an id instead of picking from the list.

### Actions

- **Plugin: recall preset** — preset name, e.g. `Default` or `Lead Vocal`. For presets inside a
  folder you can also write `Folder/Name`. Use *Learn* to copy the preset that is active right now.
  Unknown names are refused and the log lists what the plugin offers.
- **Plugin: next / previous preset** — steps through the plugin's preset list.
- **Plugin: on / off** — toggle, on or off. The plugin stays loaded.
- **Re-read Apollo setup** — re-scan units, channels and slots.

### Plugin parameters

Every parameter of a loaded plugin appears in the *Plugin parameter* list, e.g.
`Apollo Twin X › MIC 1 › Slot 2 — Lexicon 480L › Pre Delay`.

- **Plugin parameter: set** — value as **% of the knob's range** (`0`–`100`, decimals allowed),
  or a switch value such as `Limit` for switch-type controls, or `n0.25` for the raw 0–1 value.
  The engine only accepts positions, not ms/dB/Hz, and every plugin maps them differently.
  **Easiest way to hit "20 ms":** set the knob to 20 ms in Console, then press *Learn* in the action.
- **Plugin parameter: adjust (+/−)** — move by a step in % of the range. On a Stream Deck+ dial use
  `+1` for rotate right and `-1` for rotate left (or smaller steps for finer control).
  Switch-type controls move one position.
- **Plugin parameter: next / previous switch value** — cycles a switch (Comp → Limit → Comp).
- Feedback **Plugin parameter: value** — compare with a % (equals / at or above / at or below),
  a switch value, or the exact display text, e.g. `20 ms` (*Learn* fills it in).
- Variables: display text of each parameter, e.g. `$(uad-console:d1_in0_s2_p_pre_delay)` → `20 ms`.

You can also type a parameter as `slotId|Parameter Name` (e.g. `d1:in0:s2|Pre Delay`) or
`slotId|#N` for the N-th parameter.

Tracking parameter values subscribes to every parameter of every loaded plugin. If you only need to
*set* parameters, untick *Track plugin parameter values* in the connection settings.

### Hover & turn (optional)

Point the mouse at any knob, fader or send in UAD Console — or tap it on a touchscreen — and turn
an encoder: the control under the pointer moves. The button shows the plugin parameter that was
turned and its value. Everything else in this module works without it.

Companion can't move the mouse itself, so this needs the small macOS app **UAD Hover & Turn**. It
sits in the menu bar (dial icon), performs a short vertical drag on the control under the pointer
for each detent, and puts the pointer back. It only acts when the window under the pointer belongs
to UAD Console; anywhere else turns are ignored. It only accepts connections from this Mac.

#### Install

From a release (no developer tools needed):

1. Download `UAD-Hover-and-Turn-<version>-macOS.zip` from the module's GitHub release, unzip it
   and move **UAD Hover & Turn** to Applications, then open it.
2. If macOS says it can't check the app for malicious software, that build wasn't notarized:
   right-click it → **Open** → **Open** the first time.

Or build it yourself (needs the Xcode command line tools — Homebrew installs them; otherwise
`xcode-select --install`), in the module folder:

```sh
npm run build-app             # builds, signs, copies to Applications, starts it
npm run build-app:notarized   # with an Apple Developer membership: Developer ID + notarized
```

Without a Developer ID certificate, run `npm run signing-cert` once before: a local certificate, so
the permission survives rebuilds. Setting up Developer ID signing: see the module's README.

#### First start

1. macOS asks to allow **UAD Hover & Turn** under System Settings → Privacy & Security →
   **Accessibility**. Allow it. (The app's menu and window have *Allow Accessibility…*.)
2. In the app's menu or window switch on **Launch at Login**.
3. Nothing to set up in Companion: the connection finds the app by itself (127.0.0.1, port 47210),
   also when the app starts later or restarts.

#### Use it in Companion

- Preset **Touch & turn → Hover & turn**: rotate = turn the control under the pointer,
  press = fine mode (amber). Red = the app isn't ready (`$(uad-console:hover_status)` says why).
  Gray with ⚠ "disabled" = this connection is disabled in Companion.
- Or build your own: action **Hover & turn: turn control under mouse pointer** with `+1` in
  *Rotate right* and `-1` in *Rotate left*; **Hover & turn: fine mode** on the press.
- Connection settings → *Hover & turn*: on/off, pixels per detent (normal and fine), an optional
  modifier key held in fine mode, which apps may be turned, the app's port.
- Variables: `hover_status`, `hover_fine`, `hover_last_turn` (+1 / −1), `hover_blocked` (the app
  under the pointer when a turn was ignored). The turned parameter shows in the `focus_…` variables.

With a touchscreen: tap the knob, lift your finger, then turn. If your touch driver puts the pointer
back after a touch, switch that off.

#### The app's menu and window

Companion connection status, the last turn (e.g. "Last turn: UAD Console ✓ (−3, down 9 px)" or
"Last turn ignored: pointer over Safari"), Accessibility, **Enabled**, **Launch at Login**,
**Open Window…**, **Relaunch**, **Quit**. The window opens on first start and whenever you open
the app again (Finder, Spotlight, Launchpad). The icon shows a warning sign while the permission is
missing.

#### Troubleshooting

| What you see | What to do |
|---|---|
| No dial icon in the menu bar | On a MacBook with a notch, icons behind the notch are hidden when the menu bar is full — quit or hide other menu bar apps. On newer macOS check System Settings → Menu Bar. Open the app again to get its window. |
| Allowed in System Settings, app still says "Allow Accessibility" | Click **Relaunch**. If it persists: quit the app, remove *UAD Hover & Turn* from the Accessibility list with **−**, open the app and allow it again — or `tccutil reset Accessibility local.companion.uad-hover-turn`. Happens after rebuilds signed ad-hoc or after switching the signing certificate; Developer ID or `npm run signing-cert` prevents it. |
| Button red, `hover_status` = "app not running" | Start the app (or switch on Launch at Login). |
| Button red, `hover_status` = "off" or "disabled in menu bar app" | Switched off: *Hover & turn* in the connection settings, or *Enabled* in the app. |
| Button gray "disabled" | Hover & turn preset: the connection is disabled in Companion. Other presets: disabled, or UAD Console not reachable. |
| Turns do nothing, `hover_blocked` shows an app name | The pointer isn't over UAD Console. If Console has another name on your Mac, adjust *Only turn in apps matching*. |
| Only one direction works | Check `hover_last_turn` and the app's "Last turn" line while turning; check that the button's *Rotate left* action is enabled. |
| A switch toggles while turning | Turning over a switch clicks it — keep the pointer on knobs, faders and sends. |

Test the app without Companion (3 seconds to put the pointer on a knob):

```sh
(sleep 3; printf 'turn -10\n'; sleep 1) | nc 127.0.0.1 47210
```

**Command-line helper (alternative):** `npm run build-helper`, then set *Hover & turn via* to
*Command-line helper*. Companion starts it itself; the Accessibility permission then goes to
Companion instead of the app.

### Touch & turn

Select a parameter, then turn an encoder in Companion to change it. Ways to select:

- **Tap it on the overview page** (e.g. on an iPad next to the Mac): open the parameters of a plugin
  and tap the name. The bar at the top shows what the encoder controls.
- **Nudge it in UAD Console**: the parameter you move becomes the selection.
- A button with *Touch & turn: select parameter*.

- Preset **Touch & turn → Touch & turn dial** (fine 0.2 %, normal 1 %, coarse 5 % per detent).
  Rotate = change, press = **lock** the selection (amber), so moving other knobs in Console doesn't
  steal it. The button shows parameter, value and plugin.
- Actions: *Touch & turn: adjust selected parameter* (use on any encoder: +1 / −1),
  *lock / unlock*, *select parameter* (pick one from a button), *plugin on/off*.
- Variables: `focus_param`, `focus_value`, `focus_plugin`, `focus_channel`, `focus_slot`,
  `focus_id`, `focus_locked`.
- What counts as "touched": a parameter whose value changes in Console. Just clicking a knob without
  moving it isn't reported by the engine. Preset recalls (many parameters at once) are ignored, and
  changes made by Companion itself never move the selection.
- Needs *Track plugin parameter values* on. Can be switched off in the connection settings.

### Encoders from other modules (e.g. Intech EN16)

All parameter actions are normal Companion actions, so any rotary input works:

- **Surface encoders** (Stream Deck+, or an EN16 module that appears as a Companion surface):
  put *adjust* actions in the button's *rotate left* / *rotate right* steps — exactly what the dial
  and touch & turn presets do. One detent = one step.
- **Encoders that arrive as a relative value** (e.g. a module variable or trigger with +3 / −2 per
  movement): set the *Change in %* option to an expression, e.g. `$(en16:enc1_delta) * 0.5`.
  The sign gives the direction, the size gives acceleration.

### Button presets

In the *Presets* tab of this connection:

- **Plugin on/off — <your Apollo>** — every plugin slot of the unit, one group per channel
  (Unison + all insert slots). Drag a whole channel or single slots onto a page.
  Press = plugin on/off, green = on, dim with "—" = no plugin in that slot (it lights up as soon as
  you load one in Console).
- **Plugin on/off — loaded plugins** — only the slots that hold a plugin right now.
- **Parameter dials — loaded plugins** — one dial per parameter. Rotate = change (Stream Deck+),
  press = plugin on/off.
- **Templates** — the single buttons all of the above are made from, plus the on/off button in
  several **text styles**.

Every button has local variables you can change afterwards (button editor → *Local variables*;
on Companion 5.2 a dropped preset stays linked and shows just these fields):

| Variable | Meaning | Example |
|---|---|---|
| `slot` | which slot (on/off buttons) | `d0:in3:s1`, `d0:in0:unison`, `d1:aux0:s2` |
| `param` | which parameter (dials, value buttons) | `d1:in0:s2|Pre Delay` |
| `format` | what the button shows | `{plugin}\n{channel}\n{slot}` |
| `step` | dial step in % of range | `1` |
| `value` | value buttons: target % or switch value | `25`, `Plate` |

Format tokens: `{plugin}` `{plugin_full}` `{preset}` `{state}` (ON/OFF) `{channel}` `{slot}`
`{device}` `{id}`, for parameters also `{param}` `{value}` (display text, e.g. 20 ms) `{percent}`.
`\n` is a line break. The default for new buttons is set in the connection settings.

The same texts are available as the value feedbacks **Text: plugin slot** / **Text: plugin
parameter**, if you build buttons yourself.

### Feedbacks

- **Plugin: preset is active** — true while the slot has that preset loaded (*Learn* works here too).
- **Plugin: is on** — true while the plugin is switched on. Tick *Invert* for an "off" style.
- **Plugin: slot holds a plugin** — optionally a specific one (name contains …).

### Disabled state

All presets turn gray with ⚠ "disabled" (it wins over all other styles):

- **while this connection is disabled in Companion** — all presets
- **while UAD Console isn't reachable** — all presets except hover & turn, which works without it

The module isn't running while disabled, so its own feedbacks can't do this. The presets use
Companion's internal feedback *Logic: Check boolean expression* on the module's variables, which
don't exist while the connection is disabled:

```
$(uad-console:connected) != true     ← disabled or UAD Console not reachable
$(uad-console:running) != true       ← disabled (hover & turn)
```

Use the same on your own buttons, with your connection's label. Companion updates the label in
these expressions when you rename the connection.

### Variables

For every slot that holds (or held) a plugin:
`$(uad-console:d0_in3_s1_plugin)`, `…_preset`, `…_power` (ON/OFF), plus `$(uad-console:connected)`
(true while UAD Console is reachable) and `$(uad-console:running)` (always true while the module runs).
Replace `uad-console` with your connection's label.

### Preset names

The engine reports the name of the last recalled preset. If you edit the plugin afterwards, the
name stays the same. When a preset sits in a folder (artist presets, your own folders) the module
sends only the name by default. If recalls of folder presets don't work, switch
*Presets inside folders are sent as* to `Folder/Name`.
