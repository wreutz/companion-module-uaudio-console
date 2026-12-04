import { shortPluginName } from './util.js'

/** Values for one slot's variables, e.g. d0_in3_s1_preset */
export function slotVariableValues(slot) {
	return {
		[`${slot.varId}_plugin`]: slot.effectName ? shortPluginName(slot.effectName) : '',
		[`${slot.varId}_preset`]: slot.effectName ? slot.preset || '' : '',
		[`${slot.varId}_power`]: slot.effectName ? (slot.power ? 'ON' : 'OFF') : '',
	}
}

/** Display text of each parameter, e.g. d0_in3_s1_p_pre_delay = "20 ms". Emptied when unloaded. */
export function paramVariableValues(slot) {
	const values = {}
	for (const key of slot.paramKeysEver || []) values[`${slot.varId}_p_${key}`] = ''
	for (const p of slot.params || []) values[`${slot.varId}_p_${p.key}`] = p.text
	return values
}

export function UpdateVariableDefinitions(self) {
	const defs = {
		connected: { name: 'Connected to UA Mixer Engine' },
		running: { name: 'Module is running (always true; undefined while the connection is disabled)' },
		focus_param: { name: 'Touch & turn: parameter' },
		focus_value: { name: 'Touch & turn: value (display text)' },
		focus_plugin: { name: 'Touch & turn: plugin' },
		focus_channel: { name: 'Touch & turn: channel' },
		focus_slot: { name: 'Touch & turn: slot' },
		focus_id: { name: 'Touch & turn: parameter id (slot|name)' },
		focus_locked: { name: 'Touch & turn: LOCKED when locked' },
		hover_status: { name: 'Hover & turn: helper status' },
		hover_fine: { name: 'Hover & turn: FINE when fine mode is on' },
		hover_blocked: { name: 'Hover & turn: app under the pointer when a turn was ignored' },
		hover_last_turn: { name: 'Hover & turn: last turn sent (+1 / -1)' },
	}
	const showDevice = self.devices.size > 1
	for (const slot of self.slots.values()) {
		// only slots that have held a plugin this session, to keep the list readable
		if (!slot.everLoaded) continue
		const ch = self.channels.get(slot.channelId)
		const dev = ch ? self.devices.get(ch.device) : null
		const where = [showDevice ? dev?.name : null, ch?.name, slot.slotLabel].filter(Boolean).join(' › ')
		defs[`${slot.varId}_plugin`] = { name: `${where}: plugin` }
		defs[`${slot.varId}_preset`] = { name: `${where}: current preset` }
		defs[`${slot.varId}_power`] = { name: `${where}: on/off` }
		const names = new Map((slot.params || []).map((p) => [p.key, p.name]))
		for (const key of slot.paramKeysEver || []) {
			defs[`${slot.varId}_p_${key}`] = { name: `${where}: ${names.get(key) || key}` }
		}
	}
	self.setVariableDefinitions(defs)
}
