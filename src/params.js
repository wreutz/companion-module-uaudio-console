// Plugin parameters.
// Once a plugin is loaded, its slot gets a "parameters" container:
//   <slot>/parameters/N   Name             e.g. "Pre Delay"
//                         NormalizedValue  0..1, writable (this is what we set)
//                         StringValue      the engine's display text, e.g. "20 ms" (read-only)
//                         StepValue        only on switch-type controls: values ["Comp", "Limit"]
// The nodes appear a moment AFTER the plugin is loaded, so we poll for them.
// The engine only accepts normalized values; how 0..1 maps to ms/dB/Hz is up to each plugin.

import { unwrapValue } from './util.js'

const MATERIALIZE_TIMEOUT_MS = 8000
const MATERIALIZE_POLL_MS = 400
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** "Pre Delay" -> "pre_delay" (for variable names) */
export function paramKey(name) {
	return (
		String(name || '')
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '_')
			.replace(/^_+|_+$/g, '') || 'param'
	)
}

export const clamp01 = (v) => Math.min(1, Math.max(0, v))

/** Normalized value of step i of n */
export const stepToNorm = (i, n) => (n <= 1 ? 0 : i / (n - 1))

/** Which step a normalized value falls on */
export const normToStep = (v, n) => (n <= 1 ? 0 : Math.round(clamp01(v) * (n - 1)))

/**
 * @typedef {object} ParamInfo
 * @property {string} index    engine child name ("0", "1", ...)
 * @property {string} name
 * @property {string} key      variable-safe, unique within the slot
 * @property {string} path
 * @property {number} norm     0..1
 * @property {string} text     display text
 * @property {string[]|null} steps   labels of a switch-type control
 */

/** Find a parameter by name (case-insensitive) or by "#N" index. */
export function findParam(slot, wanted) {
	if (!slot?.params) return null
	wanted = String(wanted ?? '').trim()
	if (!wanted) return null
	const m = /^#(\d+)$/.exec(wanted)
	if (m) return slot.params.find((p) => p.index === m[1]) || null
	const lc = wanted.toLowerCase()
	return (
		slot.params.find((p) => p.name.toLowerCase() === lc) ||
		slot.params.find((p) => p.key === paramKey(wanted)) ||
		null
	)
}

/** Choice id for one parameter of one slot: "d0:in3:s1|Pre Delay" */
export const paramChoiceId = (slot, p) => `${slot.id}|${p.name}`

/** Split a choice id back into slot id + parameter name. */
export function splitParamChoice(id) {
	const s = String(id ?? '')
	const i = s.indexOf('|')
	return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i + 1)]
}

/**
 * Parse the user's value for "set parameter".
 *  - "25" / "25%"   -> 25 % of the range
 *  - "n0.25"        -> raw normalized 0.25
 *  - a step label   -> that step (switch-type controls), e.g. "Limit"
 * @returns {{norm: number} | {error: string}}
 */
export function parseTarget(param, raw) {
	const s = String(raw ?? '').trim()
	if (!s) return { error: 'no value given' }
	if (param.steps) {
		const i = param.steps.findIndex((x) => String(x).toLowerCase() === s.toLowerCase())
		if (i >= 0) return { norm: stepToNorm(i, param.steps.length) }
	}
	let m = /^n\s*(-?\d*\.?\d+)$/i.exec(s)
	if (m) return { norm: clamp01(Number(m[1])) }
	m = /^(-?\d*\.?\d+)\s*%?$/.exec(s)
	if (m) return { norm: clamp01(Number(m[1]) / 100) }
	return {
		error: param.steps
			? `"${s}" is not one of ${param.steps.join(', ')} and not a percentage`
			: `"${s}" is not a percentage (0-100)`,
	}
}

/**
 * Read the parameter list of a loaded slot, waiting for it to appear after a plugin load.
 * @param {import('./ua-client.js').UAClient} client
 * @param {{path: string}} slot
 * @param {() => boolean} isStale   abort when the slot's plugin changed meanwhile
 * @returns {Promise<ParamInfo[]|null>} null when stale or never appeared
 */
export async function fetchParams(client, slot, isStale) {
	const deadline = Date.now() + MATERIALIZE_TIMEOUT_MS
	let children = []
	for (;;) {
		if (isStale() || !client.connected) return null
		try {
			const node = await client.get(`${slot.path}/parameters`)
			children = Object.keys(node?.children || {}).filter((k) => /^\d+$/.test(k))
		} catch (e) {
			children = []
		}
		if (children.length > 0 || Date.now() > deadline) break
		await sleep(MATERIALIZE_POLL_MS)
	}
	if (children.length === 0) return null
	children.sort((a, b) => Number(a) - Number(b))

	const nodes = await Promise.all(
		children.map((c) => client.get(`${slot.path}/parameters/${c}`).catch(() => null)),
	)
	if (isStale()) return null

	const used = new Set()
	/** @type {ParamInfo[]} */
	const params = []
	children.forEach((index, i) => {
		const props = nodes[i]?.properties
		if (!props || !props.NormalizedValue) return
		const name = String(props.Name?.value ?? `Param ${index}`)
		let key = paramKey(name)
		if (used.has(key)) key = `${key}_${index}`
		used.add(key)
		const stepValues = Array.isArray(props.StepValue?.values) ? props.StepValue.values.map((v) => unwrapValue(v)) : null
		params.push({
			index,
			name,
			key,
			path: `${slot.path}/parameters/${index}`,
			norm: Number(props.NormalizedValue.value) || 0,
			text: String(props.StringValue?.value ?? ''),
			steps: stepValues && stepValues.length > 1 ? stepValues.map(String) : null,
		})
	})
	return params
}

/** Percent with up to 2 decimals, for Learn and variables. */
export const toPercent = (norm) => Math.round(clamp01(norm) * 10000) / 100
