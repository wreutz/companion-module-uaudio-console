// Walks the UA Mixer Engine tree and finds every plugin slot:
//   /devices/D/inputs/I/effects/S            insert slots on input strips
//   /devices/D/inputs/I/preamps/0/effects/0  the Unison slot (preamp-capable inputs only)
//   /devices/D/auxs/A/effects/S              insert slots on aux returns
// Nothing is hard-coded: devices, channel counts and slot counts all come from the engine,
// so a cascade (or an x16D next to a Twin) is just more children under /devices.

/** Run `fn` over `items` with at most `limit` in flight. */
export async function mapLimit(items, limit, fn) {
	const results = new Array(items.length)
	let next = 0
	const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (next < items.length) {
			const i = next++
			try {
				results[i] = await fn(items[i], i)
			} catch (e) {
				results[i] = undefined
			}
		}
	})
	await Promise.all(workers)
	return results
}

const numericChildren = (node) =>
	Object.keys(node?.children || {})
		.filter((k) => /^\d+$/.test(k))
		.sort((a, b) => Number(a) - Number(b))

const propValue = (node, name) => node?.properties?.[name]?.value

/** Short, stable id for a device, used in slot ids and variable names: d0, d1, ... */
export const deviceKey = (d) => `d${d}`

/**
 * @typedef {object} SlotInfo
 * @property {string} id         stable id, e.g. "d0:in3:s1" or "d0:in3:unison"
 * @property {string} varId      variable-safe prefix, e.g. "d0_in3_s1"
 * @property {string} path       engine path of the slot node
 * @property {string} channelId  e.g. "d0:in3"
 * @property {string} slotLabel  "Unison" or "Slot 1"
 * @property {number} order      sort key inside its channel
 */

/**
 * @typedef {object} ChannelInfo
 * @property {string} id
 * @property {number} device
 * @property {'input'|'aux'} kind
 * @property {number} index
 * @property {string} path
 * @property {string} name
 * @property {string} defaultName
 * @property {boolean} hidden
 */

/**
 * @param {import('./ua-client.js').UAClient} client
 * @param {{includeAuxes?: boolean, log?: Function}} opts
 */
export async function discover(client, opts = {}) {
	const log = opts.log || (() => {})
	const root = await client.get('/')
	const hasSleep = !!root?.properties?.Sleep

	const devicesNode = await client.get('/devices')
	const deviceIds = numericChildren(devicesNode).map(Number)

	/** @type {Array<{index: number, name: string, online: boolean}>} */
	const devices = []
	/** @type {ChannelInfo[]} */
	const channels = []
	/** @type {SlotInfo[]} */
	const slots = []

	for (const d of deviceIds) {
		let devNode
		try {
			devNode = await client.get(`/devices/${d}`)
		} catch (e) {
			log('warn', `Could not read /devices/${d}: ${e.message}`)
			continue
		}
		devices.push({
			index: d,
			name: String(propValue(devNode, 'DeviceName') || `Apollo ${d + 1}`),
			online: propValue(devNode, 'DeviceOnline') !== false,
		})

		const kinds = [['inputs', 'input', 'in']]
		if (opts.includeAuxes !== false && devNode?.children?.auxs) kinds.push(['auxs', 'aux', 'aux'])

		for (const [container, kind, short] of kinds) {
			let listNode
			try {
				listNode = await client.get(`/devices/${d}/${container}`)
			} catch (e) {
				continue
			}
			const indexes = numericChildren(listNode)

			const found = await mapLimit(indexes, 8, async (idxStr) => {
				const index = Number(idxStr)
				const chPath = `/devices/${d}/${container}/${index}`
				const chNode = await client.get(chPath)
				if (!chNode?.children?.effects && !chNode?.children?.preamps) return null

				const nameProp = chNode?.properties?.Name
				const defaultName = String(nameProp?.default ?? `${kind === 'aux' ? 'AUX' : 'CH'} ${index + 1}`)
				/** @type {ChannelInfo} */
				const channel = {
					id: `${deviceKey(d)}:${short}${index}`,
					device: d,
					kind,
					index,
					path: chPath,
					name: String(nameProp?.value || defaultName),
					defaultName,
					hidden: propValue(chNode, 'ChannelHidden') === true,
				}

				/** @type {SlotInfo[]} */
				const chSlots = []
				if (chNode.children.preamps) {
					const uniPath = `${chPath}/preamps/0/effects/0`
					try {
						await client.get(uniPath)
						chSlots.push({
							id: `${channel.id}:unison`,
							varId: `${deviceKey(d)}_${short}${index}_unison`,
							path: uniPath,
							channelId: channel.id,
							slotLabel: 'Unison',
							order: -1,
						})
					} catch (e) {
						// preamp without a Unison slot
					}
				}
				if (chNode.children.effects) {
					try {
						const fxNode = await client.get(`${chPath}/effects`)
						for (const s of numericChildren(fxNode)) {
							chSlots.push({
								id: `${channel.id}:s${s}`,
								varId: `${deviceKey(d)}_${short}${index}_s${s}`,
								path: `${chPath}/effects/${s}`,
								channelId: channel.id,
								slotLabel: `Slot ${s}`,
								order: Number(s),
							})
						}
					} catch (e) {
						// no inserts here
					}
				}
				return { channel, chSlots }
			})

			for (const f of found) {
				if (!f) continue
				channels.push(f.channel)
				slots.push(...f.chSlots)
			}
		}
	}

	return { hasSleep, devices, channels, slots }
}

/**
 * Flatten the plugin's preset browser tree into a list.
 * Factory presets from artists live in folders, e.g. "Carl Glanville" > "Lead Vocal".
 * @returns {Array<{name: string, path: string}>}
 */
export function flattenPresets(values, prefix = '') {
	const out = []
	for (const v of values || []) {
		if (v == null) continue
		if (typeof v !== 'object') {
			out.push({ name: String(v), path: prefix + String(v) })
			continue
		}
		const name = v.value != null ? String(v.value) : ''
		if (Array.isArray(v.children) && v.children.length > 0) {
			out.push(...flattenPresets(v.children, `${prefix}${name}/`))
		} else if (name && v.type !== 'folder') {
			out.push({ name, path: prefix + name })
		}
	}
	return out
}
