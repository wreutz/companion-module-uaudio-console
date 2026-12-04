// A small stand-in for the UA Mixer Engine, for tests only.
// Serves a tree of {path: {properties, children: [names]}} with get / set / subscribe / unsubscribe,
// NUL-framed JSON, and broadcasts changes to subscribers (like Console seeing your edits).

import net from 'node:net'

export function startMockEngine(nodes, { port = 0 } = {}) {
	const subs = new Map() // prop path -> Set<socket>
	const sockets = new Set()
	const log = []

	const send = (sock, obj) => sock.write(JSON.stringify(obj) + '\0')

	const splitProp = (path) => {
		const i = path.lastIndexOf('/')
		return [path.slice(0, i) || '/', path.slice(i + 1)]
	}

	const nodeReply = (n) => ({
		properties: n.properties || {},
		children: Object.fromEntries((n.children || []).map((c) => [c, {}])),
	})

	function handle(sock, line) {
		log.push(line)
		const sp1 = line.indexOf(' ')
		const verb = line.slice(0, sp1)
		const rest = line.slice(sp1 + 1)
		if (verb === 'get') {
			const path = rest
			if (nodes[path]) return send(sock, { path, data: nodeReply(nodes[path]) })
			const [parent, prop] = splitProp(path)
			const p = nodes[parent]?.properties?.[prop]
			if (p) return send(sock, { path, data: p })
			return send(sock, { path, error: 'Unable to resolve path for get.' })
		}
		if (verb === 'set') {
			const sp = rest.indexOf(' ')
			const target = rest.slice(0, sp)
			const value = JSON.parse(rest.slice(sp + 1))
			if (!target.endsWith('/value')) return
			const propPath = target.slice(0, -'/value'.length)
			const [parent, prop] = splitProp(propPath)
			const p = nodes[parent]?.properties?.[prop]
			if (!p) return send(sock, { path: target, error: 'Unable to resolve path for set.' })
			p.value = value
			send(sock, { path: target, data: value })
			for (const s of subs.get(propPath) || []) if (s !== sock) send(s, { path: target, data: value })
			if (prop === 'NormalizedValue') {
				// the real engine recomputes the display text; fake a plausible one
				const props = nodes[parent].properties
				const steps = props.StepValue?.values
				const text = steps
					? steps[Math.round(value * (steps.length - 1))]
					: `${Math.round(value * (props._max ?? 100))} ${props._unit ?? ''}`.trim()
				props.StringValue.value = text
				if (props.StepValue) props.StepValue.value = text
				for (const s of subs.get(`${parent}/StringValue`) || [])
					send(s, { path: `${parent}/StringValue/value`, data: text })
			}
			return
		}
		if (verb === 'subscribe') {
			const propPath = rest
			const [parent, prop] = splitProp(propPath)
			const p = nodes[parent]?.properties?.[prop]
			if (!p) return send(sock, { path: propPath, error: 'Unable to resolve path for subscribe.' })
			if (!subs.has(propPath)) subs.set(propPath, new Set())
			subs.get(propPath).add(sock)
			return send(sock, { path: `${propPath}/value`, data: p.value })
		}
		if (verb === 'unsubscribe') {
			subs.get(rest)?.delete(sock)
		}
		// unknown verbs are silently dropped, like the real engine
	}

	const server = net.createServer((sock) => {
		sockets.add(sock)
		let buf = Buffer.alloc(0)
		sock.on('data', (chunk) => {
			buf = Buffer.concat([buf, chunk])
			let i
			while ((i = buf.indexOf(0)) !== -1) {
				const line = buf.subarray(0, i).toString('utf8')
				buf = buf.subarray(i + 1)
				if (line) handle(sock, line)
			}
		})
		sock.on('close', () => {
			sockets.delete(sock)
			for (const set of subs.values()) set.delete(sock)
		})
		sock.on('error', () => {})
	})

	return new Promise((resolve) => {
		server.listen(port, '127.0.0.1', () => {
			resolve({
				port: server.address().port,
				log,
				nodes,
				/** change a value as if someone used Console, and notify subscribers */
				change(propPath, value) {
					const [parent, prop] = splitProp(propPath)
					nodes[parent].properties[prop].value = value
					for (const s of subs.get(propPath) || []) send(s, { path: `${propPath}/value`, data: value })
				},
				subscriberCount(propPath) {
					return subs.get(propPath)?.size || 0
				},
				dropClients() {
					for (const s of sockets) s.destroy()
				},
				close() {
					for (const s of sockets) s.destroy()
					return new Promise((r) => server.close(r))
				},
			})
		})
	})
}

/** A small two-Apollo tree: an "x16D" with 3 inputs and a "Twin" with 2. */
export function sampleTree() {
	const nodes = {
		'/': { properties: { Type: { type: 'string', value: 'root' } }, children: ['devices', 'plugins'] },
		'/devices': { properties: {}, children: ['0', '1'] },
		'/plugins': { properties: {}, children: ['0', '1'] },
		'/plugins/0': {
			properties: {
				Name: { type: 'string', value: 'UAD Teletronix LA-2A Silver' },
				Preset: {
					type: 'string',
					value: '',
					values: [
						{ value: 'Default', type: 'file' },
						{ value: 'Gentle', type: 'file' },
						{ value: 'Some Artist', type: 'folder', children: [{ value: 'Lead Vocal', type: 'file' }] },
					],
				},
			},
			children: [],
		},
		'/plugins/1': {
			properties: {
				Name: { type: 'string', value: 'UAD Pultec EQP-1A' },
				Preset: { type: 'string', value: '', values: [{ value: 'Default', type: 'file' }, { value: 'Air', type: 'file' }] },
			},
			children: [],
		},
	}
	const effect = (name = '', preset = '', power = false) => ({
		properties: {
			EffectName: { type: 'string', value: name },
			Preset: { type: 'string', value: preset },
			Power: { type: 'bool', value: power },
		},
		children: [],
	})
	const devices = [
		{ name: 'Apollo x16D', inputs: 3 },
		{ name: 'Apollo Twin X', inputs: 2 },
	]
	devices.forEach((dev, d) => {
		nodes[`/devices/${d}`] = {
			properties: { DeviceName: { type: 'string', value: dev.name }, DeviceOnline: { type: 'bool', value: true } },
			children: ['inputs', 'outputs'],
		}
		nodes[`/devices/${d}/inputs`] = { properties: {}, children: [...Array(dev.inputs).keys()].map(String) }
		for (let i = 0; i < dev.inputs; i++) {
			const p = `/devices/${d}/inputs/${i}`
			const hasPre = i < 2
			nodes[p] = {
				properties: {
					Name: { type: 'string', default: `ANALOG ${i + 1}`, value: `ANALOG ${i + 1}` },
					ChannelHidden: { type: 'bool', value: false },
				},
				children: hasPre ? ['effects', 'preamps', 'sends'] : ['effects', 'sends'],
			}
			nodes[`${p}/effects`] = { properties: {}, children: ['0', '1', '2', '3'] }
			for (let s = 0; s < 4; s++) nodes[`${p}/effects/${s}`] = effect()
			if (hasPre) {
				nodes[`${p}/preamps/0`] = { properties: {}, children: ['effects'] }
				nodes[`${p}/preamps/0/effects/0`] = effect()
			}
		}
	})
	// some plugins loaded
	Object.assign(nodes['/devices/0/inputs/0/effects/1'], effect('UAD Teletronix LA-2A Silver', 'Default', true))
	addParams(nodes, '/devices/0/inputs/0/effects/1', [
		['Peak Reduction', 0.4, 100, ''],
		['Gain', 0.5, 100, ''],
		['Comp/Limit', 0, 0, '', ['Comp', 'Limit']],
	])
	Object.assign(nodes['/devices/1/inputs/1/effects/0'], effect('UAD Pultec EQP-1A', '', false))
	addParams(nodes, '/devices/1/inputs/1/effects/0', [['Low Boost', 0, 10, 'dB']])
	return nodes
}

/** params: [name, norm, max, unit, steps?] */
export function addParams(nodes, slotPath, params) {
	nodes[slotPath].children = ['parameters']
	nodes[`${slotPath}/parameters`] = { properties: {}, children: params.map((_, i) => String(i)) }
	params.forEach(([name, norm, max, unit, steps], i) => {
		const text = steps ? steps[Math.round(norm * (steps.length - 1))] : `${Math.round(norm * max)} ${unit}`.trim()
		nodes[`${slotPath}/parameters/${i}`] = {
			properties: {
				Name: { type: 'string', value: name },
				StringValue: { type: 'string', value: text },
				NormalizedValue: { type: 'float', min: 0, max: 1, value: norm },
				...(steps ? { StepValue: { type: 'string', values: steps, value: text } } : {}),
				_max: max,
				_unit: unit,
			},
			children: [],
		}
	})
}

export function removeParams(nodes, slotPath) {
	for (const k of Object.keys(nodes)) if (k.startsWith(`${slotPath}/parameters`)) delete nodes[k]
	nodes[slotPath].children = []
}
