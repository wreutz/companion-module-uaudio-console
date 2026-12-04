// Looks up the preset list of a plugin.
// Every installed plugin has a catalog node /plugins/P whose "Name" matches the EffectName shown
// in a slot (e.g. "UAD Teletronix LA-3A"), and whose "Preset" property carries the preset browser
// (factory presets, artist folders and your own saved presets) as its "values".

import { flattenPresets, mapLimit } from './discovery.js'

const PRESET_CACHE_MS = 15000

export class PluginCatalog {
	/** @param {import('./ua-client.js').UAClient} client */
	constructor(client, log) {
		this.client = client
		this.log = log || (() => {})
		/** @type {Map<string, string>} plugin name -> /plugins/P */
		this.pathByName = new Map()
		this.indexPromise = null
		/** @type {Map<string, {at: number, list: Array<{name: string, path: string}>}>} */
		this.presetCache = new Map()
	}

	reset(client) {
		if (client) this.client = client
		this.pathByName.clear()
		this.indexPromise = null
		this.presetCache.clear()
	}

	async #buildIndex() {
		const node = await this.client.get('/plugins', 8000)
		const ids = Object.keys(node?.children || {})
		await mapLimit(ids, 8, async (id) => {
			const path = `/plugins/${id}`
			const name = await this.client.get(`${path}/Name`)
			const value = name?.value
			if (value) this.pathByName.set(String(value), path)
		})
		this.log('debug', `Plugin catalog indexed: ${this.pathByName.size} plugins`)
	}

	ensureIndex() {
		if (!this.indexPromise) {
			this.indexPromise = this.#buildIndex().catch((e) => {
				this.indexPromise = null
				throw e
			})
		}
		return this.indexPromise
	}

	/**
	 * @param {string} effectName as reported by a slot's EffectName
	 * @param {{fresh?: boolean}} [opts]
	 * @returns {Promise<Array<{name: string, path: string}> | null>} null when the engine does not list presets
	 */
	async presetsFor(effectName, opts = {}) {
		if (!effectName) return null
		const cached = this.presetCache.get(effectName)
		if (cached && !opts.fresh && Date.now() - cached.at < PRESET_CACHE_MS) return cached.list

		await this.ensureIndex()
		let pluginPath = this.pathByName.get(effectName)
		if (!pluginPath) {
			// a plugin installed after we indexed: rebuild once
			this.indexPromise = null
			this.pathByName.clear()
			await this.ensureIndex()
			pluginPath = this.pathByName.get(effectName)
		}
		if (!pluginPath) return null

		const prop = await this.client.get(`${pluginPath}/Preset`)
		const list = flattenPresets(prop?.values)
		this.presetCache.set(effectName, { at: Date.now(), list })
		return list.length > 0 ? list : null
	}
}
