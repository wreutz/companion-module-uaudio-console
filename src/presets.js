// Companion presets.
//
// Everything is built from two templates, so a button can be re-pointed later by editing one value:
//   "Plugin on/off"    local variables: slot   (e.g. d0:in3:s1)
//                                       format (what the button shows, e.g. "{plugin}\n{channel} {slot}")
//                                       label  (value feedback slot_text → the rendered text)
//   "Parameter dial"   local variables: param  (e.g. d1:in0:s2|Pre Delay)
//                                       format, label (value feedback param_text)
// The preset list expands the templates into one button per slot (grouped by channel, one section
// per Apollo) and one dial per parameter of each loaded plugin.

import { shortPluginName } from './util.js'
import { DISABLED_STYLE } from './styles.js'

const WHITE = 0xffffff
const BLACK = 0x000000
const DARK = 0x262626
const GREEN = 0x00a651
const DIM = 0x6e6e6e
const AMBER = 0xd4a017

export const DEFAULT_BUTTON_FORMAT = '{plugin}\\n{channel}\\n{slot}'
export const DEFAULT_DIAL_FORMAT = '{param}\\n{value}\\n{plugin}'

/** Format tokens, also used by the value feedbacks. */
export const SLOT_TOKENS = '{plugin} {plugin_full} {preset} {state} {channel} {slot} {device} {id}  —  \\n = new line'
export const PARAM_TOKENS = '{param} {value} {percent} ' + SLOT_TOKENS

const expr = (value) => ({ isExpression: true, value })

/**
 * Last feedback of every preset (highest priority): gray + ⚠ + "disabled".
 * Companion's internal expression feedback, not one of ours: a disabled connection isn't running, so
 * its own feedbacks are dropped — but its variables are then undefined, which the expression catches.
 *   'engine': `connected` is false while UAD Console is unreachable, undefined while disabled
 *   'hover':  `running` is always true while the module runs (hover & turn works without the engine)
 * `!= true` gives the same answer with loose and strict comparison. The prefix is rewritten by
 * Companion to the connection's real label on import (all prefixes except `local:` and `this:`), and
 * again when the connection is renamed.
 */
export const disabledFeedback = (connectionLabel, what = 'engine') => ({
	feedbackId: 'internal:checkExpression',
	options: { expression: `$(${connectionLabel}:${what === 'hover' ? 'running' : 'connected'}) != true` },
	style: DISABLED_STYLE,
})

/** Ready-made button texts offered in the "text styles" group. */
export const TEXT_STYLES = [
	['Plugin · channel · slot', '{plugin}\\n{channel}\\n{slot}'],
	['Plugin · preset', '{plugin}\\n{preset}'],
	['Channel · plugin', '{channel}\\n{plugin}'],
	['Plugin · ON/OFF', '{plugin}\\n{state}'],
	['Channel/slot · plugin · preset', '{channel} {slot}\\n{plugin}\\n{preset}'],
	['Plugin only', '{plugin}'],
	['Unit · channel · plugin', '{device}\\n{channel}\\n{plugin}'],
]

export function UpdatePresets(self) {
	const label = self.label || 'uad-console'
	const disabled = disabledFeedback(label)
	const buttonFormat = String(self.config?.buttonFormat || DEFAULT_BUTTON_FORMAT)
	const dialFormat = String(self.config?.dialFormat || DEFAULT_DIAL_FORMAT)

	const firstSlot = [...self.slots.values()].find((s) => s.effectName) || [...self.slots.values()][0]
	const firstParam = self.paramChoices()[0]?.id || ''

	/** @type {Record<string, any>} */
	const presets = {
		toggle_template: {
			type: 'simple',
			name: 'Plugin on/off',
			keywords: ['bypass', 'power', 'toggle', 'insert', 'unison'],
			notes:
				'Toggles the plugin in the slot set in the local variable "slot" (e.g. d0:in3:s1). ' +
				`Button text: local variable "format", tokens ${SLOT_TOKENS}.`,
			style: { text: '$(local:label)', size: 'auto', color: WHITE, bgcolor: DARK, show_topbar: false },
			previewStyle: { text: 'Plugin\nMIC 1\nSlot 1' },
			localVariables: [
				{ variableType: 'simple', variableName: 'slot', startupValue: firstSlot?.id || 'd0:in0:s0', headline: 'Slot id' },
				{ variableType: 'simple', variableName: 'format', startupValue: buttonFormat, headline: 'Button text' },
				{
					variableType: 'feedback',
					variableName: 'label',
					feedbackId: 'slot_text',
					options: { slot: expr('$(local:slot)'), format: expr('$(local:format)') },
					headline: 'Rendered button text',
				},
			],
			steps: [
				{
					down: [{ actionId: 'set_power', options: { slot: expr('$(local:slot)'), mode: 'toggle' } }],
					up: [],
				},
			],
			feedbacks: [
				{ feedbackId: 'plugin_power', options: { slot: expr('$(local:slot)') }, style: { bgcolor: GREEN, color: WHITE } },
				{
					feedbackId: 'plugin_loaded',
					options: { slot: expr('$(local:slot)'), plugin: '' },
					isInverted: true,
					style: { color: DIM, bgcolor: BLACK },
				},
				disabled,
			],
		},

		param_dial_template: {
			type: 'simple',
			name: 'Parameter dial',
			keywords: ['parameter', 'knob', 'encoder', 'dial', 'rotary'],
			notes:
				'Rotate to change the parameter in the local variable "param" (e.g. d1:in0:s2|Pre Delay), ' +
				'press to switch the plugin on/off. Step size: local variable "step" (% of range). ' +
				`Text: local variable "format", tokens ${PARAM_TOKENS}.`,
			style: { text: '$(local:label)', size: 'auto', color: WHITE, bgcolor: DARK, show_topbar: false },
			previewStyle: { text: 'Pre Delay\n20 ms' },
			localVariables: [
				{ variableType: 'simple', variableName: 'param', startupValue: firstParam, headline: 'Parameter (slot|name)' },
				{ variableType: 'simple', variableName: 'step', startupValue: 1, headline: 'Step per detent (% of range)' },
				{ variableType: 'simple', variableName: 'format', startupValue: dialFormat, headline: 'Button text' },
				{
					variableType: 'feedback',
					variableName: 'label',
					feedbackId: 'param_text',
					options: { param: expr('$(local:param)'), format: expr('$(local:format)') },
					headline: 'Rendered button text',
				},
			],
			steps: [
				{
					down: [{ actionId: 'set_power', options: { slot: expr('$(local:param)'), mode: 'toggle' } }],
					up: [],
					rotate_left: [
						{ actionId: 'param_adjust', options: { param: expr('$(local:param)'), delta: expr('-$(local:step)') } },
					],
					rotate_right: [
						{ actionId: 'param_adjust', options: { param: expr('$(local:param)'), delta: expr('$(local:step)') } },
					],
				},
			],
			feedbacks: [
				{ feedbackId: 'plugin_power', options: { slot: expr('$(local:param)') }, style: { bgcolor: GREEN, color: WHITE } },
				disabled,
			],
		},

		param_button_template: {
			type: 'simple',
			name: 'Parameter value button',
			keywords: ['parameter', 'set', 'value', 'snapshot'],
			notes:
				'Sets the parameter in "param" to "value" (% of range or a switch value). ' +
				'Lights up while the parameter is at that value. Tip: set the knob in Console, then open the ' +
				'action and press Learn.',
			style: { text: '$(local:label)', size: 'auto', color: WHITE, bgcolor: DARK, show_topbar: false },
			previewStyle: { text: 'Pre Delay\n50 %' },
			localVariables: [
				{ variableType: 'simple', variableName: 'param', startupValue: firstParam, headline: 'Parameter (slot|name)' },
				{ variableType: 'simple', variableName: 'value', startupValue: '50', headline: 'Value (% or switch value)' },
				{ variableType: 'simple', variableName: 'format', startupValue: '{param}\\n{value}', headline: 'Button text' },
				{
					variableType: 'feedback',
					variableName: 'label',
					feedbackId: 'param_text',
					options: { param: expr('$(local:param)'), format: expr('$(local:format)') },
					headline: 'Rendered button text',
				},
			],
			steps: [
				{
					down: [{ actionId: 'param_set', options: { param: expr('$(local:param)'), value: expr('$(local:value)') } }],
					up: [],
				},
			],
			feedbacks: [
				{
					feedbackId: 'param_value',
					options: { param: expr('$(local:param)'), compare: 'eq', value: expr('$(local:value)'), tolerance: 0.5 },
					style: { bgcolor: AMBER, color: BLACK },
				},
				disabled,
			],
		},
	}

	presets.touch_turn = {
		type: 'simple',
		name: 'Touch & turn dial',
		keywords: ['touch', 'turn', 'focus', 'encoder', 'knob', 'en16', 'dial'],
		notes:
			'Move any knob in UAD Console, then turn this encoder to change it. Press = lock the selection ' +
			'(amber), so moving other knobs in Console does not steal it. Step: local variable "step" (% of range).',
		style: { text: '$(local:label)', size: 'auto', color: WHITE, bgcolor: DARK, show_topbar: false },
		previewStyle: { text: 'Touch & turn\nPre Delay\n20 ms' },
		localVariables: [
			{ variableType: 'simple', variableName: 'step', startupValue: 1, headline: 'Step per detent (% of range)' },
			{ variableType: 'simple', variableName: 'format', startupValue: dialFormat, headline: 'Button text' },
			{
				variableType: 'feedback',
				variableName: 'label',
				feedbackId: 'focus_text',
				options: { format: expr('$(local:format)'), none: 'Touch & turn\\nmove a knob\\nin Console' },
				headline: 'Rendered button text',
			},
		],
		steps: [
			{
				down: [{ actionId: 'focus_lock', options: { mode: 'toggle' } }],
				up: [],
				rotate_left: [{ actionId: 'focus_adjust', options: { delta: expr('-$(local:step)') } }],
				rotate_right: [{ actionId: 'focus_adjust', options: { delta: expr('$(local:step)') } }],
			},
		],
		feedbacks: [
			{ feedbackId: 'focus_active', options: {}, style: { bgcolor: 0x1f3b57, color: WHITE } },
			{ feedbackId: 'focus_locked', options: {}, style: { bgcolor: AMBER, color: BLACK } },
			disabled,
		],
	}

	presets.hover_turn = {
		type: 'simple',
		name: 'Hover & turn dial',
		keywords: ['hover', 'mouse', 'pointer', 'touch', 'turn', 'encoder', 'knob', 'en16', 'dial'],
		notes:
			'Point the mouse at any knob, fader or send in UAD Console and turn: the control under the pointer moves. ' +
			'Press = fine mode (amber). Red = helper not running (see connection settings). ' +
			'The text shows the plugin parameter that was turned.',
		style: { text: '$(local:label)', size: 'auto', color: WHITE, bgcolor: DARK, show_topbar: false },
		previewStyle: { text: 'Hover & turn\nPre Delay\n20 ms' },
		localVariables: [
			{ variableType: 'simple', variableName: 'format', startupValue: dialFormat, headline: 'Button text' },
			{
				variableType: 'feedback',
				variableName: 'label',
				feedbackId: 'focus_text',
				options: { format: expr('$(local:format)'), none: 'Hover & turn\\npoint at\\na knob' },
				headline: 'Rendered button text',
			},
		],
		steps: [
			{
				down: [{ actionId: 'hover_fine', options: { mode: 'toggle' } }],
				up: [],
				rotate_left: [{ actionId: 'hover_turn', options: { delta: -1 } }],
				rotate_right: [{ actionId: 'hover_turn', options: { delta: 1 } }],
			},
		],
		feedbacks: [
			{ feedbackId: 'hover_fine', options: {}, style: { bgcolor: AMBER, color: BLACK } },
			{ feedbackId: 'hover_ready', options: {}, isInverted: true, style: { bgcolor: 0x8b1a1a, color: WHITE } },
			disabledFeedback(label, 'hover'),
		],
	}

	// ---- structure
	const structure = []
	structure.push({
		id: 'templates',
		name: 'Templates',
		description:
			'Drop one, then set its local variables: "slot" / "param" picks the target, "format" picks what the button shows.',
		definitions: [
			{
				id: 'templates_basic',
				type: 'simple',
				name: 'Single templates',
				presets: ['toggle_template', 'param_dial_template', 'param_button_template'],
			},
			{
				id: 'templates_text_styles',
				type: 'template',
				name: 'Plugin on/off — text styles',
				description: 'The same on/off button with different text. Change "slot" after dropping it.',
				presetId: 'toggle_template',
				templateVariableName: 'format',
				templateValues: TEXT_STYLES.map(([name, value]) => ({ name, value })),
			},
		],
	})

	structure.push({
		id: 'touch_turn',
		name: 'Touch & turn',
		description:
			'Hover & turn: point at a knob in UAD Console and turn (macOS helper). ' +
			'Touch & turn: nudge a knob in Console or tap it on the overview page, then turn.',
		definitions: [
			{ id: 'hover_turn_group', type: 'simple', name: 'Hover & turn', presets: ['hover_turn'] },
			{
				id: 'touch_turn_steps',
				type: 'template',
				name: 'Touch & turn dial',
				presetId: 'touch_turn',
				templateVariableName: 'step',
				templateValues: [
					{ name: 'Fine (0.2 % per detent)', value: 0.2 },
					{ name: 'Normal (1 %)', value: 1 },
					{ name: 'Coarse (5 %)', value: 5 },
				],
			},
		],
	})

	const slotsByChannel = new Map()
	for (const slot of self.slots.values()) {
		if (!slotsByChannel.has(slot.channelId)) slotsByChannel.set(slot.channelId, [])
		slotsByChannel.get(slot.channelId).push(slot)
	}

	// currently loaded plugins, across all units
	const loaded = [...self.slots.values()].filter((s) => s.effectName)
	if (loaded.length) {
		structure.push({
			id: 'loaded_onoff',
			name: 'Plugin on/off — loaded plugins',
			description: 'One button per slot that holds a plugin right now.',
			definitions: [
				{
					id: 'loaded_onoff_group',
					type: 'template',
					name: 'Loaded plugins',
					presetId: 'toggle_template',
					templateVariableName: 'slot',
					templateValues: sortSlots(self, loaded).map((s) => ({ name: slotName(self, s, true), value: s.id })),
				},
			],
		})
	}

	// every slot, one section per Apollo, one group per channel
	const channels = [...self.channels.values()].sort(
		(a, b) => a.device - b.device || (a.kind === b.kind ? 0 : a.kind === 'input' ? -1 : 1) || a.index - b.index,
	)
	for (const dev of [...self.devices.values()].sort((a, b) => a.index - b.index)) {
		const groups = []
		for (const ch of channels) {
			if (ch.device !== dev.index) continue
			const slots = (slotsByChannel.get(ch.id) || []).sort((a, b) => a.order - b.order)
			if (!slots.length) continue
			groups.push({
				id: `onoff_${ch.id}`,
				type: 'template',
				name: channelName(ch),
				presetId: 'toggle_template',
				templateVariableName: 'slot',
				templateValues: slots.map((s) => ({ name: s.slotLabel, value: s.id })),
			})
		}
		if (!groups.length) continue
		const count = groups.reduce((n, g) => n + g.templateValues.length, 0)
		structure.push({
			id: `onoff_d${dev.index}`,
			name: `Plugin on/off — ${dev.name}`,
			description: `All ${count} plugin slots, by channel. Empty slots show "—" until a plugin is loaded.`,
			keywords: [dev.name],
			definitions: groups,
		})
	}

	// parameters of loaded plugins: one group per plugin
	const paramGroups = []
	for (const slot of sortSlots(self, loaded)) {
		if (!slot.params?.length) continue
		paramGroups.push({
			id: `dial_${slot.id}`,
			type: 'template',
			name: slotName(self, slot, true),
			presetId: 'param_dial_template',
			templateVariableName: 'param',
			templateValues: slot.params.map((p) => ({ name: p.name, value: `${slot.id}|${p.name}` })),
		})
	}
	if (paramGroups.length) {
		structure.push({
			id: 'param_dials',
			name: 'Parameter dials — loaded plugins',
			description: 'For Stream Deck+ dials: rotate to change, press for plugin on/off. Also work as plain buttons.',
			definitions: paramGroups,
		})
	}

	self.setPresetDefinitions(structure, presets)
}

function channelName(ch) {
	return ch.kind === 'aux' ? `AUX ${ch.index + 1}: ${ch.name}` : ch.name
}

function slotName(self, slot, withPlugin) {
	const ch = self.channels.get(slot.channelId)
	const dev = self.devices.get(ch?.device)
	const parts = []
	if (self.devices.size > 1) parts.push(dev?.name)
	parts.push(ch ? channelName(ch) : slot.channelId, slot.slotLabel)
	let s = parts.filter(Boolean).join(' › ')
	if (withPlugin && slot.effectName) s += ` — ${shortPluginName(slot.effectName)}`
	return s
}

function sortSlots(self, slots) {
	return [...slots].sort((a, b) => {
		const ca = self.channels.get(a.channelId)
		const cb = self.channels.get(b.channelId)
		return ca.device - cb.device || ca.index - cb.index || a.order - b.order
	})
}

/**
 * Render a button text format for a slot (and optionally one parameter).
 * "\n" in the format becomes a line break.
 */
export function renderFormat(self, format, slot, param) {
	const ch = slot ? self.channels.get(slot.channelId) : null
	const dev = ch ? self.devices.get(ch.device) : null
	const loaded = !!slot?.effectName
	const tokens = {
		plugin: loaded ? shortPluginName(slot.effectName) : '—',
		plugin_full: loaded ? slot.effectName : '—',
		preset: loaded ? slot.preset || '' : '',
		state: loaded ? (slot.power ? 'ON' : 'OFF') : '',
		channel: ch ? channelName(ch) : '?',
		slot: slot?.slotLabel ?? '?',
		device: dev?.name ?? '',
		id: slot?.id ?? '',
		param: param?.name ?? '',
		value: param?.text ?? '',
		percent: param ? `${Math.round(param.norm * 1000) / 10}%` : '',
	}
	return String(format ?? '')
		.replace(/\\n/g, '\n')
		.replace(/\{(\w+)\}/g, (m, k) => (k in tokens ? tokens[k] : m))
		.replace(/\n{2,}/g, '\n')
		.trim()
}
