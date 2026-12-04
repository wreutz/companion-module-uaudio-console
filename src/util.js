/** Pushes normally carry the raw value; tolerate {value: x} as well. */
export function unwrapValue(data) {
	if (data && typeof data === 'object' && !Array.isArray(data) && 'value' in data) return data.value
	return data
}

/** "UAD Teletronix LA-3A" -> "Teletronix LA-3A" */
export function shortPluginName(name) {
	return String(name || '').replace(/^UAD\s+/i, '')
}

const lastSegment = (s) => {
	const i = s.lastIndexOf('/')
	return i >= 0 ? s.slice(i + 1) : s
}

/**
 * Does the slot's current preset equal what the user asked for?
 * Accepts either the plain preset name ("Lead Vocal") or folder path ("Carl Glanville/Lead Vocal"),
 * whichever form the engine reports.
 */
export function presetMatches(current, wanted) {
	current = String(current ?? '')
	wanted = String(wanted ?? '')
	if (!wanted) return false
	if (current === wanted) return true
	if (!current) return false
	return lastSegment(current) === lastSegment(wanted) && (!current.includes('/') || !wanted.includes('/'))
}

/**
 * Find a preset entry by folder path first, then by plain name.
 * @param {Array<{name: string, path: string}>} list
 */
export function resolvePreset(list, wanted) {
	return list.find((p) => p.path === wanted) || list.find((p) => p.name === wanted) || null
}

/** Index of the slot's current preset inside the plugin's list, or -1. */
export function findPresetIndex(list, current) {
	if (!current) return -1
	let i = list.findIndex((p) => p.path === current)
	if (i < 0) i = list.findIndex((p) => p.name === current)
	return i
}
