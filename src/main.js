import { InstanceBase, InstanceStatus } from '@companion-module/base'
import { UpgradeScripts } from './upgrades.js'
import { UpdateActions } from './actions.js'
import { UpdateFeedbacks } from './feedbacks.js'
import { UpdateVariableDefinitions, slotVariableValues, paramVariableValues } from './variables.js'
import { UAClient } from './ua-client.js'
import { discover } from './discovery.js'
import { PluginCatalog } from './catalog.js'
import { GetConfigFields } from './config.js'
import { UpdatePresets } from './presets.js'
import { handleOverviewRequest, overviewText } from './overview.js'
import { HoverHelper, HoverAppClient } from './hover.js'
import { presetMatches, resolvePreset, findPresetIndex, shortPluginName, unwrapValue } from './util.js'
import {
	fetchParams,
	findParam,
	paramChoiceId,
	splitParamChoice,
	parseTarget,
	clamp01,
	stepToNorm,
	normToStep,
	toPercent,
} from './params.js'

export { UpgradeScripts }

export default class UADConsoleInstance extends InstanceBase {
	constructor(internal) {
		super(internal)
		/** @type {Map<number, {index: number, name: string, online: boolean}>} */
		this.devices = new Map()
		/** @type {Map<string, import('./discovery.js').ChannelInfo>} */
		this.channels = new Map()
		/** @type {Map<string, any>} slot id -> slot info + live state */
		this.slots = new Map()
		/** @type {Map<string, (data: any) => void>} "<prop>/value" -> handler */
		this.watchers = new Map()

		this.client = null
		this.catalog = null
		this.discovering = false
		this.rediscoverQueued = false
		this.discoveryRetry = null
		this.defsTimer = null
		this.flushTimer = null
		this.pendingFeedbacks = new Set()
		this.pendingVariables = {}
		/** touch & turn: "slotId|Param" of the parameter last moved in Console */
		this.focus = null
		this.focusLocked = false
		this.touchBurst = null
		/** hover & turn */
		this.hover = null
		this.hoverFine = false
		this.hoverActiveAt = 0
	}

	async init(config) {
		this.config = config
		this.updateDefinitions()
		this.startClient()
		this.startHover()
	}

	async destroy() {
		clearTimeout(this.discoveryRetry)
		clearTimeout(this.defsTimer)
		clearTimeout(this.flushTimer)
		clearTimeout(this.onlineTimer)
		clearTimeout(this.touchBurstTimer)
		this.hover?.stop()
		this.hover = null
		this.client?.destroy()
		this.client = null
	}

	async configUpdated(config) {
		const old = this.config || {}
		this.config = config
		const hoverKeys = [
			'hoverEnabled', 'hoverMode', 'hoverPort', 'hoverPx', 'hoverFinePx', 'hoverFineMod', 'hoverHelperPath', 'hoverAllow',
		]
		if (hoverKeys.some((k) => old[k] !== config[k])) this.startHover()
		if (old.host !== config.host || Number(old.port) !== Number(config.port)) {
			this.startClient()
		} else if (old.includeAuxes !== config.includeAuxes || old.trackParams !== config.trackParams) {
			this.runDiscovery()
		} else {
			this.updateDefinitions()
		}
	}

	getConfigFields() {
		return GetConfigFields({ label: this.label, overview: overviewText(this, { maxLines: 120 }) })
	}

	/** Overview page at http://<companion>/instance/<connection label>/ */
	async handleHttpRequest(request) {
		return handleOverviewRequest(this, request)
	}

	logOverview() {
		for (const line of overviewText(this).split('\n')) this.log('info', line)
	}

	// ------------------------------------------------------------------ connection

	startClient() {
		this.client?.destroy()
		this.watchers.clear()
		this.updateStatus(InstanceStatus.Connecting, 'Waiting for UA Mixer Engine')

		const host = String(this.config?.host || '127.0.0.1').trim()
		const port = Number(this.config?.port) || 4710
		const client = new UAClient({ host, port, log: (level, msg) => this.log(level, msg) })
		this.client = client
		if (this.catalog) this.catalog.reset(client)
		else this.catalog = new PluginCatalog(client, (level, msg) => this.log(level, msg))

		client.on('connected', () => {
			this.watchers.clear()
			this.catalog.reset(client)
			this.queueVariables({ connected: true })
			this.queueFeedbacks('disabled')
			this.runDiscovery()
		})
		client.on('disconnected', (err) => {
			this.updateStatus(
				InstanceStatus.ConnectionFailure,
				err?.code === 'ECONNREFUSED'
					? 'UA Mixer Engine not running (start UAD Console once)'
					: 'Disconnected from UA Mixer Engine',
			)
			this.queueVariables({ connected: false })
			this.queueFeedbacks('disabled')
		})
		client.on('message', (path, data) => {
			const handler = this.watchers.get(path)
			if (handler) handler(data)
		})
		client.on('engineError', (path, error) => this.log('debug', `Engine error for ${path}: ${error}`))

		client.start()
	}

	/** Subscribe to a property and route its pushes (and set-acks) to `handler`. */
	watch(propPath, handler) {
		this.watchers.set(`${propPath}/value`, handler)
		this.client?.subscribe(propPath)
	}

	unwatch(propPath) {
		this.watchers.delete(`${propPath}/value`)
		this.client?.unsubscribe(propPath)
	}

	// ------------------------------------------------------------------ discovery

	async runDiscovery() {
		if (!this.client?.connected) return
		if (this.discovering) {
			this.rediscoverQueued = true
			return
		}
		this.discovering = true
		clearTimeout(this.discoveryRetry)
		this.updateStatus(InstanceStatus.Connecting, 'Reading Apollo setup')
		try {
			const result = await discover(this.client, {
				includeAuxes: this.config?.includeAuxes !== false,
				log: (level, msg) => this.log(level, msg),
			})
			this.applyDiscovery(result)
			const online = result.devices.filter((d) => d.online).length
			this.log(
				'info',
				`Found ${result.devices.length} Apollo(s) (${online} online): ` +
					result.devices.map((d) => d.name).join(', ') +
					` — ${result.channels.length} channels, ${result.slots.length} plugin slots`,
			)
			this.updateStatus(InstanceStatus.Ok, result.devices.length === 0 ? 'Engine running, no Apollo found' : null)
			// warm the preset index in the background so the first step/recall is quick
			this.catalog.ensureIndex().catch((e) => this.log('debug', `Catalog index failed: ${e.message}`))
		} catch (e) {
			this.log('error', `Reading the Apollo setup failed: ${e.message}`)
			this.updateStatus(InstanceStatus.UnknownError, `Discovery failed: ${e.message}`)
			this.discoveryRetry = setTimeout(() => this.runDiscovery(), 5000)
		} finally {
			this.discovering = false
			if (this.rediscoverQueued) {
				this.rediscoverQueued = false
				this.runDiscovery()
			}
		}
	}

	applyDiscovery({ hasSleep, devices, channels, slots }) {
		const oldWatched = new Set(this.watchers.keys())
		const oldSlots = this.slots

		this.devices = new Map(devices.map((d) => [d.index, { ...d }]))
		this.channels = new Map(channels.map((c) => [c.id, c]))
		this.slots = new Map()
		for (const s of slots) {
			const prev = oldSlots.get(s.id)
			this.slots.set(s.id, {
				...s,
				effectName: prev?.path === s.path ? prev.effectName : '',
				preset: prev?.path === s.path ? prev.preset : '',
				power: prev?.path === s.path ? prev.power : false,
				everLoaded: prev?.everLoaded || false,
				params: prev?.path === s.path ? prev.params : null,
				paramsGen: 0,
				paramKeysEver: prev?.paramKeysEver || new Set(),
			})
		}

		const keep = new Set()
		const watchKeep = (propPath, handler) => {
			keep.add(`${propPath}/value`)
			this.watch(propPath, handler)
		}

		for (const dev of this.devices.values()) {
			watchKeep(`/devices/${dev.index}/DeviceOnline`, (data) => this.onDeviceOnline(dev.index, data))
		}
		for (const ch of this.channels.values()) {
			watchKeep(`${ch.path}/Name`, (data) => {
				const name = String(unwrapValue(data) || ch.defaultName)
				if (name !== ch.name) {
					ch.name = name
					this.scheduleDefinitions()
				}
			})
		}
		for (const slot of this.slots.values()) {
			watchKeep(`${slot.path}/EffectName`, (data) => this.onEffectName(slot, data))
			if (slot.effectName) {
				keep.add(`${slot.path}/Preset/value`)
				keep.add(`${slot.path}/Power/value`)
				this.watchSlotDetails(slot)
			}
		}

		for (const key of oldWatched) {
			// parameter subscriptions are managed by loadParams/clearParams
			if (key.includes('/parameters/')) continue
			if (!keep.has(key)) this.unwatch(key.slice(0, -'/value'.length))
		}
		for (const slot of this.slots.values()) {
			if (slot.effectName) this.loadParams(slot)
		}

		if (hasSleep) this.client.startKeepAlive()

		this.updateDefinitions()
		this.queueAllSlotVariables()
		this.queueFeedbacks('preset_active', 'plugin_power', 'plugin_loaded', 'param_value')
	}

	onDeviceOnline(index, data) {
		const dev = this.devices.get(index)
		if (!dev) return
		const online = unwrapValue(data) !== false
		if (online === dev.online) return
		dev.online = online
		this.log('info', `${dev.name} is now ${online ? 'online' : 'offline'}`)
		// slot layout of a unit that just appeared may differ; re-read it
		clearTimeout(this.onlineTimer)
		this.onlineTimer = setTimeout(() => this.runDiscovery(), 1500)
	}

	watchSlotDetails(slot) {
		this.watch(`${slot.path}/Preset`, (data) => {
			const preset = String(unwrapValue(data) ?? '')
			// the first push after subscribing is the current value, not a change
			if (slot.presetKnown && preset !== slot.preset) slot.presetChangedAt = Date.now()
			slot.presetKnown = true
			slot.preset = preset
			this.queueVariables(slotVariableValues(slot))
			this.queueFeedbacks('preset_active')
		})
		this.watch(`${slot.path}/Power`, (data) => {
			slot.power = unwrapValue(data) === true
			this.queueVariables(slotVariableValues(slot))
			this.queueFeedbacks('plugin_power')
		})
	}

	onEffectName(slot, data) {
		const name = String(unwrapValue(data) ?? '')
		if (name === slot.effectName && (name === '' || this.watchers.has(`${slot.path}/Preset/value`))) return
		const wasLoaded = !!slot.effectName
		const changed = name !== slot.effectName
		slot.effectName = name

		if (name) {
			if (!slot.everLoaded) {
				slot.everLoaded = true
				this.scheduleDefinitions() // new variables for this slot
			}
			this.watchSlotDetails(slot)
			if (changed || !slot.params) {
				this.clearParams(slot)
				this.loadParams(slot)
			}
		} else {
			this.unwatch(`${slot.path}/Preset`)
			this.unwatch(`${slot.path}/Power`)
			slot.preset = ''
			slot.power = false
			this.clearParams(slot)
		}
		// dropdown labels show the loaded plugin, so refresh them
		if (wasLoaded !== !!name || name) this.scheduleDefinitions()
		this.queueVariables(slotVariableValues(slot))
		this.queueFeedbacks('preset_active', 'plugin_power', 'plugin_loaded')
	}

	// ------------------------------------------------------------------ batching

	queueFeedbacks(...types) {
		for (const t of types) this.pendingFeedbacks.add(t)
		// the button-text feedbacks depend on the same state
		if (types.some((t) => t !== 'param_value')) this.pendingFeedbacks.add('slot_text')
		this.pendingFeedbacks.add('param_text')
		this.pendingFeedbacks.add('focus_text')
		this.scheduleFlush()
	}

	queueVariables(values) {
		Object.assign(this.pendingVariables, values)
		this.scheduleFlush()
	}

	queueAllSlotVariables() {
		const values = {}
		for (const slot of this.slots.values()) {
			if (slot.everLoaded) Object.assign(values, slotVariableValues(slot), paramVariableValues(slot))
		}
		this.queueVariables(values)
	}

	// ------------------------------------------------------------------ parameters

	trackParams() {
		return this.config?.trackParams !== false
	}

	/** (Re)read the parameter list of a loaded slot and subscribe to its values. */
	async loadParams(slot) {
		const gen = ++slot.paramsGen
		const effect = slot.effectName
		const isStale = () => gen !== slot.paramsGen || slot.effectName !== effect || !this.client?.connected
		let params
		try {
			params = await fetchParams(this.client, slot, isStale)
		} catch (e) {
			this.log('debug', `Reading parameters of ${slot.path} failed: ${e.message}`)
			return
		}
		if (isStale()) return
		if (!params) {
			this.log('debug', `${shortPluginName(effect)} at ${slot.path} exposes no parameters`)
			return
		}
		this.unwatchParams(slot)
		slot.params = params
		for (const p of params) {
			slot.paramKeysEver.add(p.key)
			if (this.trackParams()) this.watchParam(slot, p)
		}
		this.scheduleDefinitions() // parameter dropdown + variables
		this.queueVariables(paramVariableValues(slot))
		this.queueFeedbacks('param_value')
	}

	watchParam(slot, p) {
		this.watch(`${p.path}/NormalizedValue`, (data) => {
			const v = Number(unwrapValue(data))
			if (!Number.isFinite(v)) return
			const changed = Math.abs(v - p.norm) > 1e-9
			p.norm = v
			if (changed && !this.isOwnWrite(p, v)) this.noteExternalChange(slot, p)
			this.queueFeedbacks('param_value')
		})
		this.watch(`${p.path}/StringValue`, (data) => {
			p.text = String(unwrapValue(data) ?? '')
			this.queueVariables({ [`${slot.varId}_p_${p.key}`]: p.text })
			if (this.isFocused(slot, p)) this.queueFocusVariables()
			this.queueFeedbacks('param_value')
		})
	}

	unwatchParams(slot) {
		for (const p of slot.params || []) {
			this.unwatch(`${p.path}/NormalizedValue`)
			this.unwatch(`${p.path}/StringValue`)
		}
	}

	clearParams(slot) {
		slot.paramsGen++
		this.unwatchParams(slot)
		const had = slot.params
		slot.params = null
		if (had) {
			this.queueVariables(paramVariableValues(slot))
			this.queueFeedbacks('param_value')
			this.scheduleDefinitions()
		}
	}

	paramChoices() {
		const showDevice = this.devices.size > 1
		const choices = []
		for (const { id } of this.slotChoices()) {
			const slot = this.slots.get(id)
			if (!slot?.effectName || !slot.params) continue
			const ch = this.channels.get(slot.channelId)
			const dev = this.devices.get(ch.device)
			const where = [
				showDevice ? dev?.name : null,
				ch.kind === 'aux' ? `AUX ${ch.index + 1}: ${ch.name}` : ch.name,
				`${slot.slotLabel} — ${shortPluginName(slot.effectName)}`,
			]
				.filter(Boolean)
				.join(' › ')
			for (const p of slot.params) choices.push({ id: paramChoiceId(slot, p), label: `${where} › ${p.name}` })
		}
		if (choices.length === 0) choices.push({ id: '', label: 'No plugin parameters found yet' })
		return choices
	}

	/** Resolve a "slot|Parameter" option to {slot, param}, logging why not. */
	resolveParam(choiceId, what, { quiet = false } = {}) {
		const [slotId, name] = splitParamChoice(choiceId)
		const slot = this.slots.get(slotId)
		const warn = (msg) => !quiet && this.log('warn', `${what}: ${msg}`)
		if (!slot) return warn(`unknown slot "${slotId}"`), null
		if (!slot.effectName) return warn(`${slot.path} has no plugin loaded`), null
		if (!slot.params) return warn(`parameters of ${shortPluginName(slot.effectName)} are not available (yet)`), null
		const param = findParam(slot, name)
		if (!param) {
			warn(
				`${shortPluginName(slot.effectName)} has no parameter "${name}". ` +
					`It has: ${slot.params
						.slice(0, 20)
						.map((p) => p.name)
						.join(', ')}${slot.params.length > 20 ? ', …' : ''}`,
			)
			return null
		}
		return { slot, param }
	}

	writeParam(param, norm) {
		if (!this.client?.connected) {
			this.log('warn', 'Parameter: not connected to the UA Mixer Engine')
			return
		}
		norm = Math.round(clamp01(norm) * 1e6) / 1e6
		param.norm = norm // optimistic, so fast encoder turns accumulate
		// remember what we wrote, so its echo isn't mistaken for a knob moved in Console
		const now = Date.now()
		param.recentWrites = (param.recentWrites || []).filter((w) => now - w.at < 2000)
		param.recentWrites.push({ v: norm, at: now })
		this.client.set(`${param.path}/NormalizedValue`, norm)
		this.queueFeedbacks('param_value')
	}

	setParam(choiceId, rawValue) {
		const r = this.resolveParam(choiceId, 'Set parameter')
		if (!r) return
		const target = parseTarget(r.param, rawValue)
		if ('error' in target) {
			this.log('warn', `Set parameter ${r.param.name}: ${target.error}`)
			return
		}
		this.writeParam(r.param, target.norm)
	}

	// ------------------------------------------------------------------ touch & turn

	isOwnWrite(p, v) {
		const now = Date.now()
		return (p.recentWrites || []).some((w) => now - w.at < 2000 && Math.abs(w.v - v) < 1e-5)
	}

	/**
	 * A parameter changed outside Companion (someone moved it in Console).
	 * Changes are collected for a short window: a single knob being moved becomes the focus,
	 * a burst of many parameters (preset recall, plugin load) is ignored.
	 */
	noteExternalChange(slot, p) {
		// while hover & turn is dragging, always show what it turns (even when the selection is locked)
		const hovering = Date.now() - this.hoverActiveAt < 1500
		if (!hovering && (this.config?.touchTurn === false || this.focusLocked)) return
		if (slot.presetChangedAt && Date.now() - slot.presetChangedAt < 600) return
		if (!this.touchBurst) {
			this.touchBurst = { first: null, ids: new Set(), hover: hovering }
			this.touchBurstTimer = setTimeout(() => this.finishTouchBurst(), 150)
		}
		const id = paramChoiceId(slot, p)
		if (!this.touchBurst.first) this.touchBurst.first = id
		this.touchBurst.ids.add(id)
	}

	finishTouchBurst() {
		const burst = this.touchBurst
		this.touchBurst = null
		if (!burst || (this.focusLocked && !burst.hover)) return
		// 1-2 parameters = a knob (some knobs move a linked one); more = preset recall
		if (burst.ids.size > 2) return
		this.setFocus(burst.first, { quiet: true })
	}

	setFocus(choiceId, { quiet = false } = {}) {
		const id = String(choiceId ?? '').trim()
		if (!id) {
			this.focus = null
		} else {
			const r = this.resolveParam(id, 'Touch & turn', { quiet })
			if (!r) return
			this.focus = paramChoiceId(r.slot, r.param)
		}
		this.queueFocusVariables()
		this.queueFeedbacks('focus_active', 'focus_locked')
	}

	focusTarget() {
		if (!this.focus) return null
		return this.resolveParam(this.focus, 'Touch & turn', { quiet: true })
	}

	isFocused(slot, p) {
		return !!this.focus && this.focus === paramChoiceId(slot, p)
	}

	setFocusLock(mode) {
		this.focusLocked = mode === 'lock' ? true : mode === 'unlock' ? false : !this.focusLocked
		this.queueFocusVariables()
		this.queueFeedbacks('focus_locked')
	}

	adjustFocus(deltaPercent) {
		if (!this.focus) {
			this.log('debug', 'Touch & turn: no parameter selected yet. Move a knob in Console first.')
			return
		}
		// quiet when the plugin was removed: an encoder would otherwise log on every detent
		if (!this.focusTarget()) return
		this.adjustParam(this.focus, deltaPercent)
	}

	queueFocusVariables() {
		const r = this.focusTarget()
		const slot = r?.slot
		const ch = slot ? this.channels.get(slot.channelId) : null
		this.queueVariables({
			focus_id: r ? this.focus : '',
			focus_param: r?.param.name ?? '',
			focus_value: r?.param.text ?? '',
			focus_plugin: slot?.effectName ? shortPluginName(slot.effectName) : '',
			focus_channel: ch ? (ch.kind === 'aux' ? `AUX ${ch.index + 1}: ${ch.name}` : ch.name) : '',
			focus_slot: slot?.slotLabel ?? '',
			focus_locked: this.focusLocked ? 'LOCKED' : '',
		})
	}

	// ------------------------------------------------------------------ hover & turn

	startHover() {
		this.hover?.stop()
		this.hover = null
		const c = this.config || {}
		if (c.hoverEnabled === false) {
			this.setHoverStatus('off')
			return
		}
		const numv = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d)
		const log = (level, msg) => this.log(level, msg)
		let helper
		if ((c.hoverMode || 'app') === 'app') {
			helper = new HoverAppClient({
				port: numv(c.hoverPort, 47210),
				config: {
					px: numv(c.hoverPx, 3),
					finePx: numv(c.hoverFinePx, 1),
					fineMod: String(c.hoverFineMod || 'none'),
					allow: String(c.hoverAllow || 'UAD Console|com\\.uaudio'),
				},
				log,
			})
		} else {
			// command-line helper, started by Companion (Accessibility permission goes to Companion)
			const num = (v, d) => String(numv(v, d))
			helper = new HoverHelper({
				path: String(c.hoverHelperPath || '').trim() || undefined,
				args: [
					'--px', num(c.hoverPx, 3),
					'--fine-px', num(c.hoverFinePx, 1),
					'--fine-mod', String(c.hoverFineMod || 'none'),
					'--allow', String(c.hoverAllow || 'UAD Console|com\\.uaudio'),
				],
				log,
			})
		}
		this.hover = helper
		helper.on('status', (st) => this.setHoverStatus(st))
		helper.on('grab', () => {
			this.hoverActiveAt = Date.now()
			this.queueVariables({ hover_blocked: '' })
		})
		helper.on('blocked', (msg) => {
			this.queueVariables({ hover_blocked: msg.app || 'nothing' })
			this.log('debug', `Hover & turn ignored: ${msg.reason}${msg.app ? ` (${msg.app})` : ''}`)
		})
		helper.start()
		this.setHoverStatus(helper.status)
	}

	setHoverStatus(status) {
		this.hoverStatus = status
		this.queueVariables({ hover_status: status })
		this.queueFeedbacks('hover_ready', 'disabled')
	}

	/** For the "Disabled" feedback: can buttons of this kind do anything right now? */
	isDisabled(what) {
		if (what === 'hover') return this.hoverStatus === 'off' || this.hoverStatus === 'disabled in menu bar app'
		return !this.client?.connected
	}

	hoverTurn(steps) {
		const n = Number(steps)
		if (!Number.isFinite(n) || n === 0) return
		const unusable = ['helper not built', 'needs macOS', 'app not running', 'off']
		if (!this.hover || unusable.includes(this.hoverStatus)) {
			// say it once per session, not on every encoder detent
			if (!this.hoverHintShown) {
				this.hoverHintShown = true
				this.log(
					'info',
					this.hoverStatus === 'off'
						? 'Hover & turn is switched off in the connection settings.'
						: this.hoverStatus === 'needs macOS'
							? 'Hover & turn only works on macOS.'
							: this.hoverStatus === 'app not running'
								? 'Hover & turn is optional and needs the "UAD Hover & Turn" menu bar app. Install it with "npm run build-app" in the module folder and start it; the connection finds it by itself.'
								: 'Hover & turn is optional and its helper is not installed. To use it, run "npm run build-helper" in the module folder and restart the connection.',
				)
			}
			return
		}
		this.hoverActiveAt = Date.now()
		const sent = this.hover.turn(n, this.hoverFine)
		this.queueVariables({ hover_last_turn: `${n > 0 ? '+' : ''}${n}${sent ? '' : ' (not sent)'}` })
		this.log('debug', `Hover & turn: ${n > 0 ? '+' : ''}${n}${this.hoverFine ? ' fine' : ''}${sent ? '' : ' (app not connected)'}`)
	}

	setHoverFine(mode) {
		this.hoverFine = mode === 'on' ? true : mode === 'off' ? false : !this.hoverFine
		this.queueVariables({ hover_fine: this.hoverFine ? 'FINE' : '' })
		this.queueFeedbacks('hover_fine')
	}

	adjustParam(choiceId, deltaPercent) {
		const r = this.resolveParam(choiceId, 'Adjust parameter')
		if (!r) return
		const delta = Number(deltaPercent)
		if (!Number.isFinite(delta) || delta === 0) return
		const { param } = r
		if (param.steps) {
			const n = param.steps.length
			const i = normToStep(param.norm, n) + Math.sign(delta)
			if (i < 0 || i >= n) return
			this.writeParam(param, stepToNorm(i, n))
		} else {
			this.writeParam(param, param.norm + delta / 100)
		}
	}

	/** Next/previous value of a switch-type control (e.g. Comp → Limit), with wrap. */
	stepParam(choiceId, direction, wrap) {
		const r = this.resolveParam(choiceId, 'Step parameter')
		if (!r) return
		const { param } = r
		const n = param.steps ? param.steps.length : 0
		if (n < 2) {
			this.log('warn', `Step parameter: ${param.name} is not a switch-type control; use "adjust" instead`)
			return
		}
		let i = normToStep(param.norm, n) + (direction === 'prev' ? -1 : 1)
		if (i < 0 || i >= n) {
			if (!wrap) return
			i = (i + n) % n
		}
		this.writeParam(param, stepToNorm(i, n))
	}

	/** Current value for Learn, in the form the set action accepts. */
	learnParamValue(choiceId) {
		const r = this.resolveParam(choiceId, 'Learn', { quiet: true })
		if (!r) return undefined
		const { param } = r
		if (param.steps) return param.steps[normToStep(param.norm, param.steps.length)]
		return String(toPercent(param.norm))
	}

	paramMatches(options) {
		const r = this.resolveParam(options.param, 'Parameter feedback', { quiet: true })
		if (!r) return false
		const { param } = r
		const mode = options.compare || 'eq'
		if (mode === 'text') {
			return param.text.trim().toLowerCase() === String(options.value ?? '').trim().toLowerCase()
		}
		const target = parseTarget(param, options.value)
		if ('error' in target) return false
		if (param.steps && mode === 'eq') {
			const n = param.steps.length
			return normToStep(param.norm, n) === normToStep(target.norm, n)
		}
		const cur = param.norm * 100
		const want = target.norm * 100
		if (mode === 'gte') return cur >= want - 1e-6
		if (mode === 'lte') return cur <= want + 1e-6
		const tol = Number.isFinite(Number(options.tolerance)) ? Number(options.tolerance) : 0.5
		return Math.abs(cur - want) <= tol
	}

	scheduleFlush() {
		if (this.flushTimer) return
		this.flushTimer = setTimeout(() => {
			this.flushTimer = null
			const vars = this.pendingVariables
			this.pendingVariables = {}
			if (Object.keys(vars).length) this.setVariableValues(vars)
			const fbs = [...this.pendingFeedbacks]
			this.pendingFeedbacks.clear()
			if (fbs.length) this.checkFeedbacks(...fbs)
		}, 25)
	}

	scheduleDefinitions() {
		clearTimeout(this.defsTimer)
		this.defsTimer = setTimeout(() => this.updateDefinitions(), 400)
	}

	updateDefinitions() {
		clearTimeout(this.defsTimer)
		UpdateActions(this)
		UpdateFeedbacks(this)
		UpdateVariableDefinitions(this)
		UpdatePresets(this)
		this.queueFocusVariables()
		this.queueFeedbacks('slot_text', 'param_text', 'focus_text', 'focus_active', 'focus_locked')
		this.queueVariables({ connected: !!this.client?.connected })
		this.queueAllSlotVariables()
	}

	// ------------------------------------------------------------------ choices

	slotChoices() {
		const showDevice = this.devices.size > 1
		const loadedOnly = this.config?.loadedOnly !== false
		const includeHidden = this.config?.includeHidden === true
		const choices = []
		const sorted = [...this.slots.values()].sort((a, b) => {
			const ca = this.channels.get(a.channelId)
			const cb = this.channels.get(b.channelId)
			return (
				ca.device - cb.device ||
				(ca.kind === cb.kind ? 0 : ca.kind === 'input' ? -1 : 1) ||
				ca.index - cb.index ||
				a.order - b.order
			)
		})
		for (const slot of sorted) {
			const ch = this.channels.get(slot.channelId)
			if (!ch) continue
			if (ch.hidden && !includeHidden && !slot.effectName) continue
			if (loadedOnly && !slot.effectName) continue
			const dev = this.devices.get(ch.device)
			const parts = []
			if (showDevice) parts.push(dev?.name || `Apollo ${ch.device + 1}`)
			parts.push(ch.kind === 'aux' ? `AUX ${ch.index + 1}: ${ch.name}` : ch.name)
			parts.push(slot.slotLabel + (slot.effectName ? ` — ${shortPluginName(slot.effectName)}` : ' (empty)'))
			choices.push({ id: slot.id, label: parts.join(' › ') })
		}
		if (choices.length === 0) choices.push({ id: '', label: 'No plugin slots found yet' })
		return choices
	}

	// ------------------------------------------------------------------ commands

	/** Slot by id; also accepts a parameter id ("slot|Param") so dial presets can toggle their plugin. */
	slotById(id) {
		return this.slots.get(String(id ?? '').split('|')[0].trim())
	}

	getLoadedSlot(slotId, what) {
		const slot = this.slotById(slotId)
		if (!slot) {
			this.log('warn', `${what}: unknown slot "${slotId}"`)
			return null
		}
		if (!slot.effectName) {
			this.log('warn', `${what}: ${slot.path} has no plugin loaded`)
			return null
		}
		if (!this.client?.connected) {
			this.log('warn', `${what}: not connected to the UA Mixer Engine`)
			return null
		}
		return slot
	}

	async recallPreset(slotId, wanted) {
		const slot = this.getLoadedSlot(slotId, 'Recall preset')
		if (!slot) return
		wanted = String(wanted ?? '').trim()
		if (!wanted) {
			this.log('warn', 'Recall preset: no preset name given')
			return
		}
		let list = null
		try {
			list = await this.catalog.presetsFor(slot.effectName)
		} catch (e) {
			this.log('debug', `Preset list for ${slot.effectName} unavailable: ${e.message}`)
		}
		let value = wanted
		if (list) {
			let entry = resolvePreset(list, wanted)
			if (!entry) {
				// a user preset saved a moment ago: refresh once
				list = await this.catalog.presetsFor(slot.effectName, { fresh: true }).catch(() => null)
				entry = list ? resolvePreset(list, wanted) : null
			}
			if (!entry) {
				this.log(
					'warn',
					`"${shortPluginName(slot.effectName)}" has no preset "${wanted}". ` +
						`Available: ${(list || [])
							.slice(0, 12)
							.map((p) => p.path)
							.join(', ')}${list && list.length > 12 ? ', …' : ''}`,
				)
				return
			}
			value = this.config?.presetFormat === 'path' ? entry.path : entry.name
		} else {
			this.log('debug', `Engine does not list presets for ${slot.effectName}; sending "${wanted}" unchecked`)
		}
		this.client.set(`${slot.path}/Preset`, value)
	}

	async stepPreset(slotId, direction, wrap) {
		const slot = this.getLoadedSlot(slotId, 'Step preset')
		if (!slot) return
		let list
		try {
			list = await this.catalog.presetsFor(slot.effectName)
		} catch (e) {
			this.log('warn', `Step preset: could not read presets of ${slot.effectName}: ${e.message}`)
			return
		}
		if (!list || list.length === 0) {
			this.log('warn', `Step preset: the engine lists no presets for ${slot.effectName}`)
			return
		}
		const cur = findPresetIndex(list, slot.preset)
		let next
		if (cur < 0) next = direction === 'prev' ? list.length - 1 : 0
		else next = cur + (direction === 'prev' ? -1 : 1)
		if (next < 0 || next >= list.length) {
			if (!wrap) return
			next = (next + list.length) % list.length
		}
		const entry = list[next]
		this.client.set(`${slot.path}/Preset`, this.config?.presetFormat === 'path' ? entry.path : entry.name)
	}

	setPower(slotId, mode) {
		const slot = this.getLoadedSlot(slotId, 'Plugin on/off')
		if (!slot) return
		const value = mode === 'on' ? true : mode === 'off' ? false : !slot.power
		this.client.set(`${slot.path}/Power`, value)
	}

	slotHasPreset(slotId, wanted) {
		const slot = this.slotById(slotId)
		if (!slot || !slot.effectName) return false
		return presetMatches(slot.preset, String(wanted ?? '').trim())
	}
}
