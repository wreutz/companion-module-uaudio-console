export function slotOption(self) {
	const choices = self.slotChoices()
	return {
		id: 'slot',
		type: 'dropdown',
		label: 'Plugin slot',
		choices,
		default: choices[0]?.id ?? '',
		allowCustom: true,
		allowInvalidValues: true,
		minChoicesForSearch: 8,
		tooltip: 'Channel and slot on the Apollo. Ids look like d0:in3:s1 (device 0, input 3, slot 1) or d0:in0:unison.',
	}
}

export function paramOption(self) {
	const choices = self.paramChoices()
	return {
		id: 'param',
		type: 'dropdown',
		label: 'Plugin parameter',
		choices,
		default: choices[0]?.id ?? '',
		allowCustom: true,
		allowInvalidValues: true,
		minChoicesForSearch: 8,
		tooltip:
			'Slot and parameter. Custom values look like d0:in3:s1|Pre Delay (slot id, a bar, the parameter name as shown in the list).',
	}
}

export function UpdateActions(self) {
	self.setActionDefinitions({
		param_set: {
			name: 'Plugin parameter: set',
			description:
				'Set a parameter to a position: 0–100 (% of the knob range), a switch value like "Limit", or n0.25 (raw). ' +
				'Easiest: set the knob in Console, then press Learn.',
			options: [
				paramOption(self),
				{
					id: 'value',
					type: 'textinput',
					label: 'Value (% of range, or switch value)',
					default: '50',
					useVariables: true,
				},
			],
			callback: (action) => self.setParam(action.options.param, action.options.value),
			learn: (action) => {
				const value = self.learnParamValue(action.options.param)
				return value === undefined ? undefined : { value }
			},
		},

		param_adjust: {
			name: 'Plugin parameter: adjust (+/−)',
			description:
				'Move a parameter by a step in % of its range. Use +1 / −1 on a Stream Deck+ dial (rotate right / left). ' +
				'Switch-type controls move one position.',
			options: [
				paramOption(self),
				{
					id: 'delta',
					type: 'number',
					label: 'Change in % of range (negative = down)',
					default: 1,
					min: -100,
					max: 100,
					step: 0.1,
				},
			],
			callback: (action) => self.adjustParam(action.options.param, action.options.delta),
		},

		param_step: {
			name: 'Plugin parameter: next / previous switch value',
			description: 'For switch-type controls (e.g. Comp/Limit, mode or type selectors).',
			options: [
				paramOption(self),
				{
					id: 'direction',
					type: 'dropdown',
					label: 'Direction',
					default: 'next',
					choices: [
						{ id: 'next', label: 'Next' },
						{ id: 'prev', label: 'Previous' },
					],
				},
				{ id: 'wrap', type: 'checkbox', label: 'Wrap around', default: true },
			],
			callback: (action) => self.stepParam(action.options.param, action.options.direction, action.options.wrap),
		},

		recall_preset: {
			name: 'Plugin: recall preset',
			description: 'Load a named preset into the plugin in a slot. Use "Learn" to copy the preset that is active now.',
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
			callback: async (action) => {
				await self.recallPreset(action.options.slot, action.options.preset)
			},
			learn: (action) => {
				const slot = self.slotById(action.options.slot)
				return slot?.preset ? { preset: slot.preset } : undefined
			},
		},

		step_preset: {
			name: 'Plugin: next / previous preset',
			description: "Step through the plugin's preset list (factory, artist folders and your own presets).",
			options: [
				slotOption(self),
				{
					id: 'direction',
					type: 'dropdown',
					label: 'Direction',
					default: 'next',
					choices: [
						{ id: 'next', label: 'Next' },
						{ id: 'prev', label: 'Previous' },
					],
				},
				{
					id: 'wrap',
					type: 'checkbox',
					label: 'Wrap around at the ends',
					default: true,
				},
			],
			callback: async (action) => {
				await self.stepPreset(action.options.slot, action.options.direction, action.options.wrap)
			},
		},

		set_power: {
			name: 'Plugin: on / off',
			description: 'Switch the plugin in a slot on or off (bypass). The plugin stays loaded.',
			options: [
				slotOption(self),
				{
					id: 'mode',
					type: 'dropdown',
					label: 'Mode',
					default: 'toggle',
					choices: [
						{ id: 'toggle', label: 'Toggle' },
						{ id: 'on', label: 'On' },
						{ id: 'off', label: 'Off' },
					],
				},
			],
			callback: (action) => {
				self.setPower(action.options.slot, action.options.mode)
			},
		},

		focus_adjust: {
			name: 'Touch & turn: adjust selected parameter',
			description:
				'Changes the parameter you last moved in Console. Use on an encoder: rotate right +1, rotate left −1. ' +
				'Switch-type controls move one position.',
			options: [
				{
					id: 'delta',
					type: 'number',
					label: 'Change in % of range (negative = down)',
					default: 1,
					min: -100,
					max: 100,
					step: 0.1,
				},
			],
			callback: (action) => self.adjustFocus(action.options.delta),
		},

		focus_lock: {
			name: 'Touch & turn: lock / unlock selection',
			description: 'While locked, moving other knobs in Console does not change which parameter the encoder controls.',
			options: [
				{
					id: 'mode',
					type: 'dropdown',
					label: 'Mode',
					default: 'toggle',
					choices: [
						{ id: 'toggle', label: 'Toggle' },
						{ id: 'lock', label: 'Lock' },
						{ id: 'unlock', label: 'Unlock' },
					],
				},
			],
			callback: (action) => self.setFocusLock(action.options.mode),
		},

		focus_select: {
			name: 'Touch & turn: select parameter',
			description: 'Select the parameter for touch & turn from a button instead of moving it in Console.',
			options: [paramOption(self)],
			callback: (action) => self.setFocus(action.options.param),
		},

		focus_power: {
			name: 'Touch & turn: plugin on/off',
			description: 'Switches the plugin of the selected parameter on or off.',
			options: [
				{
					id: 'mode',
					type: 'dropdown',
					label: 'Mode',
					default: 'toggle',
					choices: [
						{ id: 'toggle', label: 'Toggle' },
						{ id: 'on', label: 'On' },
						{ id: 'off', label: 'Off' },
					],
				},
			],
			callback: (action) => self.focus && self.setPower(self.focus, action.options.mode),
		},

		hover_turn: {
			name: 'Hover & turn: turn control under mouse pointer',
			description:
				'Turns whatever knob, fader or send is under the mouse pointer in UAD Console (macOS helper required). ' +
				'Use on an encoder: rotate right +1, rotate left −1. Ignored when the pointer is not over UAD Console.',
			options: [
				{
					id: 'delta',
					type: 'number',
					label: 'Detents (negative = down/left)',
					default: 1,
					min: -50,
					max: 50,
					step: 1,
				},
			],
			callback: (action) => self.hoverTurn(action.options.delta),
		},

		hover_fine: {
			name: 'Hover & turn: fine mode',
			description: 'Fine mode uses the smaller drag distance per detent (and the fine modifier key, if set).',
			options: [
				{
					id: 'mode',
					type: 'dropdown',
					label: 'Mode',
					default: 'toggle',
					choices: [
						{ id: 'toggle', label: 'Toggle' },
						{ id: 'on', label: 'On' },
						{ id: 'off', label: 'Off' },
					],
				},
			],
			callback: (action) => self.setHoverFine(action.options.mode),
		},

		log_overview: {
			name: 'Write overview to log',
			description: 'Writes every loaded plugin with its slot id, preset and on/off state to the connection log.',
			options: [],
			callback: () => self.logOverview(),
		},

		rescan: {
			name: 'Re-read Apollo setup',
			description: 'Re-scan devices, channels and slots (e.g. after adding a unit to the cascade).',
			options: [],
			callback: async () => {
				self.catalog?.reset()
				await self.runDiscovery()
			},
		},
	})
}
