import { slotOption, paramOption } from './actions.js'
import { DISABLED_STYLE } from './styles.js'
import { renderFormat, SLOT_TOKENS, PARAM_TOKENS, DEFAULT_BUTTON_FORMAT, DEFAULT_DIAL_FORMAT } from './presets.js'
import { splitParamChoice, findParam } from './params.js'

const GREEN = 0x00a651
const AMBER = 0xd4a017
const WHITE = 0xffffff
const BLACK = 0x000000

export function UpdateFeedbacks(self) {
	self.setFeedbackDefinitions({
		preset_active: {
			type: 'boolean',
			name: 'Plugin: preset is active',
			description: 'True while the plugin in the slot has this preset loaded. Use "Learn" to copy the current one.',
			defaultStyle: { bgcolor: AMBER, color: BLACK },
			options: [
				slotOption(self),
				{
					id: 'preset',
					type: 'textinput',
					label: 'Preset name (or Folder/Name)',
					default: '',
					useVariables: true,
				},
			],
			callback: (feedback) => self.slotHasPreset(feedback.options.slot, feedback.options.preset),
			learn: (feedback) => {
				const slot = self.slotById(feedback.options.slot)
				return slot?.preset ? { preset: slot.preset } : undefined
			},
		},

		plugin_power: {
			type: 'boolean',
			name: 'Plugin: is on',
			description: 'True while the plugin in the slot is switched on (not bypassed). Invert it to show "off".',
			defaultStyle: { bgcolor: GREEN, color: WHITE },
			options: [slotOption(self)],
			callback: (feedback) => {
				const slot = self.slotById(feedback.options.slot)
				return !!(slot && slot.effectName && slot.power)
			},
		},

		param_value: {
			type: 'boolean',
			name: 'Plugin parameter: value',
			description:
				'Compare a parameter with a value: % of range (or a switch value), or the display text shown in Console (e.g. "20 ms").',
			defaultStyle: { bgcolor: AMBER, color: BLACK },
			options: [
				paramOption(self),
				{
					id: 'compare',
					type: 'dropdown',
					label: 'Compare',
					default: 'eq',
					choices: [
						{ id: 'eq', label: 'equals (% or switch value)' },
						{ id: 'gte', label: 'at or above (%)' },
						{ id: 'lte', label: 'at or below (%)' },
						{ id: 'text', label: 'display text equals' },
					],
				},
				{
					id: 'value',
					type: 'textinput',
					label: 'Value',
					default: '50',
					useVariables: true,
				},
				{
					id: 'tolerance',
					type: 'number',
					label: 'Tolerance for "equals" (% points)',
					default: 0.5,
					min: 0,
					max: 50,
					step: 0.1,
				},
			],
			callback: (feedback) => self.paramMatches(feedback.options),
			learn: (feedback) => {
				if (feedback.options.compare === 'text') {
					const r = self.resolveParam(feedback.options.param, 'Learn', { quiet: true })
					return r ? { value: r.param.text } : undefined
				}
				const value = self.learnParamValue(feedback.options.param)
				return value === undefined ? undefined : { value }
			},
		},

		slot_text: {
			type: 'value',
			name: 'Text: plugin slot',
			description: `Text for a button or local variable. Tokens: ${SLOT_TOKENS}`,
			options: [
				slotOption(self),
				{
					id: 'format',
					type: 'textinput',
					label: 'Format',
					default: DEFAULT_BUTTON_FORMAT,
					tooltip: SLOT_TOKENS,
				},
			],
			callback: (feedback) => renderFormat(self, feedback.options.format, self.slotById(feedback.options.slot), null),
		},

		param_text: {
			type: 'value',
			name: 'Text: plugin parameter',
			description: `Text for a button or local variable. Tokens: ${PARAM_TOKENS}`,
			options: [
				paramOption(self),
				{
					id: 'format',
					type: 'textinput',
					label: 'Format',
					default: DEFAULT_DIAL_FORMAT,
					tooltip: PARAM_TOKENS,
				},
			],
			callback: (feedback) => {
				const [slotId, name] = splitParamChoice(feedback.options.param)
				const slot = self.slotById(slotId)
				const param = slot ? findParam(slot, name) : null
				return renderFormat(self, feedback.options.format, slot, param || { name, text: '', norm: 0 })
			},
		},

		focus_text: {
			type: 'value',
			name: 'Text: touch & turn parameter',
			description: `Text for the parameter selected for touch & turn. Tokens: ${PARAM_TOKENS}`,
			options: [
				{
					id: 'format',
					type: 'textinput',
					label: 'Format',
					default: DEFAULT_DIAL_FORMAT,
					tooltip: PARAM_TOKENS,
				},
				{
					id: 'none',
					type: 'textinput',
					label: 'Text when nothing is selected',
					default: 'Touch & turn\\nmove a knob\\nin Console',
				},
			],
			callback: (feedback) => {
				const r = self.focusTarget()
				if (!r) return renderFormat(self, feedback.options.none, null, null)
				return renderFormat(self, feedback.options.format, r.slot, r.param)
			},
		},

		focus_active: {
			type: 'boolean',
			name: 'Touch & turn: a parameter is selected',
			defaultStyle: { bgcolor: 0x1f3b57, color: WHITE },
			options: [],
			callback: () => !!self.focusTarget(),
		},

		focus_locked: {
			type: 'boolean',
			name: 'Touch & turn: selection is locked',
			defaultStyle: { bgcolor: AMBER, color: BLACK },
			options: [],
			callback: () => !!self.focusLocked,
		},

		hover_fine: {
			type: 'boolean',
			name: 'Hover & turn: fine mode is on',
			defaultStyle: { bgcolor: AMBER, color: BLACK },
			options: [],
			callback: () => !!self.hoverFine,
		},

		disabled: {
			type: 'boolean',
			name: 'Disabled',
			description:
				'Shows a button as disabled: hover & turn switched off (connection settings or the menu bar app), ' +
				'or no connection to UAD Console. Put it last, so it wins over other styles.',
			defaultStyle: DISABLED_STYLE,
			options: [
				{
					id: 'what',
					type: 'dropdown',
					label: 'Disabled when',
					default: 'engine',
					choices: [
						{ id: 'engine', label: 'not connected to UAD Console' },
						{ id: 'hover', label: 'hover & turn is switched off' },
					],
				},
			],
			callback: (feedback) => self.isDisabled(feedback.options.what),
		},

		hover_ready: {
			type: 'boolean',
			name: 'Hover & turn: helper is ready',
			description: 'Invert it to warn when the helper is missing or lacks the Accessibility permission.',
			defaultStyle: { bgcolor: GREEN, color: WHITE },
			options: [],
			callback: () => self.hoverStatus === 'ready',
		},

		plugin_loaded: {
			type: 'boolean',
			name: 'Plugin: slot holds a plugin',
			description: 'True while a plugin is loaded in the slot (optionally a specific one).',
			defaultStyle: { bgcolor: 0x333333, color: WHITE },
			options: [
				slotOption(self),
				{
					id: 'plugin',
					type: 'textinput',
					label: 'Plugin name contains (empty = any)',
					default: '',
					useVariables: true,
				},
			],
			callback: (feedback) => {
				const slot = self.slotById(feedback.options.slot)
				if (!slot?.effectName) return false
				const want = String(feedback.options.plugin || '')
					.trim()
					.toLowerCase()
				return !want || slot.effectName.toLowerCase().includes(want)
			},
		},
	})
}
