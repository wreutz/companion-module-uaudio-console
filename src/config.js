/**
 * @param {{label?: string, overview?: string}} [info] shown at the top; Companion re-reads this
 * every time the connection settings are opened or saved.
 */
export function GetConfigFields(info = {}) {
	const page = `/instance/${encodeURIComponent(info.label || '')}/`
	return [
		{
			type: 'static-text',
			id: 'overview',
			width: 12,
			label: 'What the module sees',
			value:
				`**[Open the overview page](${page})** — every unit, channel and slot with plugin, preset, ` +
				'on/off, parameters and the ids to copy, with a refresh button. ' +
				'This list updates when you reopen or save these settings.\n\n' +
				'```\n' +
				(info.overview || 'Not connected yet.') +
				'\n```',
		},
		{
			type: 'static-text',
			id: 'info',
			width: 12,
			label: 'About',
			value:
				'Talks to the UA Mixer Engine (the background process behind UAD Console) on TCP port 4710. ' +
				'The engine only listens on this Mac, so run Companion on the same computer as UAD Console. ' +
				'Unofficial: Universal Audio does not document or support this API.',
		},
		{
			type: 'textinput',
			id: 'host',
			label: 'Engine host',
			width: 8,
			default: '127.0.0.1',
		},
		{
			type: 'number',
			id: 'port',
			label: 'Engine port',
			width: 4,
			default: 4710,
			min: 1,
			max: 65535,
		},
		{
			type: 'checkbox',
			id: 'loadedOnly',
			label: 'Only list slots that currently hold a plugin',
			width: 6,
			default: true,
		},
		{
			type: 'checkbox',
			id: 'includeHidden',
			label: 'List empty slots on hidden channels',
			width: 6,
			default: false,
		},
		{
			type: 'checkbox',
			id: 'includeAuxes',
			label: 'Include aux return inserts',
			width: 6,
			default: true,
		},
		{
			type: 'checkbox',
			id: 'trackParams',
			label: 'Track plugin parameter values (variables + feedback)',
			width: 6,
			default: true,
		},
		{
			type: 'checkbox',
			id: 'touchTurn',
			label: 'Touch & turn: moving a knob in Console selects it for the encoder',
			width: 6,
			default: true,
		},
		{
			type: 'static-text',
			id: 'hoverInfo',
			width: 12,
			label: 'Hover & turn (macOS)',
			value:
				'Optional. Point at any knob in UAD Console and turn an encoder. Everything else works without it. ' +
				'Recommended: the **UAD Hover & Turn** menu bar app — run `npm run build-app` once in the module ' +
				'folder (installs it to Applications and starts it), allow it under Accessibility, and switch on ' +
				'*Launch at Login* in its menu. This connection finds it by itself.',
		},
		{
			type: 'checkbox',
			id: 'hoverEnabled',
			label: 'Hover & turn (uses the menu bar app or helper when available)',
			width: 4,
			default: true,
		},
		{
			type: 'dropdown',
			id: 'hoverMode',
			label: 'Hover & turn via',
			width: 4,
			default: 'app',
			choices: [
				{ id: 'app', label: 'Menu bar app (recommended)' },
				{ id: 'cli', label: 'Command-line helper started by Companion' },
			],
		},
		{
			type: 'number',
			id: 'hoverPort',
			label: 'Menu bar app port',
			width: 4,
			default: 47210,
			min: 1024,
			max: 65535,
			isVisibleExpression: "$(options:hoverMode) != 'cli'",
		},
		{
			type: 'number',
			id: 'hoverPx',
			label: 'Pixels per detent',
			width: 4,
			default: 3,
			min: 1,
			max: 50,
		},
		{
			type: 'number',
			id: 'hoverFinePx',
			label: 'Pixels per detent (fine)',
			width: 4,
			default: 1,
			min: 1,
			max: 50,
		},
		{
			type: 'dropdown',
			id: 'hoverFineMod',
			label: 'Fine mode also holds key',
			width: 4,
			default: 'none',
			choices: [
				{ id: 'none', label: 'none' },
				{ id: 'shift', label: 'Shift' },
				{ id: 'command', label: 'Command' },
				{ id: 'control', label: 'Control' },
			],
			tooltip: 'Some plugins drag more finely with a modifier key held. Leave on "none" unless you know yours does.',
		},
		{
			type: 'textinput',
			id: 'hoverAllow',
			label: 'Only turn in apps matching',
			width: 4,
			default: 'UAD Console|com\\.uaudio',
			tooltip: 'Regular expression on the app name and bundle id of the window under the pointer.',
		},
		{
			type: 'textinput',
			id: 'hoverHelperPath',
			label: 'Helper path (empty = module folder)',
			width: 4,
			default: '',
			isVisibleExpression: "$(options:hoverMode) == 'cli'",
		},
		{
			type: 'static-text',
			id: 'presetsInfo',
			width: 12,
			label: 'Button presets',
			value:
				'Default text of new on/off and dial buttons. Each placed button keeps its own copy in its local ' +
				'variable "format". Tokens: {plugin} {plugin_full} {preset} {state} {channel} {slot} {device} {id}, ' +
				'for dials also {param} {value} {percent}. Write \\n for a line break.',
		},
		{
			type: 'textinput',
			id: 'buttonFormat',
			label: 'On/off button text',
			width: 6,
			default: '{plugin}\\n{channel}\\n{slot}',
		},
		{
			type: 'textinput',
			id: 'dialFormat',
			label: 'Dial button text',
			width: 6,
			default: '{param}\\n{value}\\n{plugin}',
		},
		{
			type: 'dropdown',
			id: 'presetFormat',
			label: 'Presets inside folders are sent as',
			width: 6,
			default: 'name',
			choices: [
				{ id: 'name', label: 'Preset name only (Lead Vocal)' },
				{ id: 'path', label: 'Folder/Name (Carl Glanville/Lead Vocal)' },
			],
		},
	]
}
