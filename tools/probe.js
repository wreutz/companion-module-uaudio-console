#!/usr/bin/env node
// Read-only check of what the module will see. Run on the Mac with UAD Console:
//   node tools/probe.js            list Apollos, channels and loaded plugins
//   node tools/probe.js --presets  also list each loaded plugin's presets
//   node tools/probe.js --params   also list each loaded plugin's parameters (id, % position, display text)
//   node tools/probe.js --watch    print live changes (pick presets / bypass in Console to see the exact strings)
// It never writes anything to the engine.

import { UAClient } from '../src/ua-client.js'
import { discover } from '../src/discovery.js'
import { PluginCatalog } from '../src/catalog.js'
import { fetchParams, toPercent } from '../src/params.js'

const args = process.argv.slice(2)
const host = args.find((a) => a.startsWith('--host='))?.split('=')[1] || '127.0.0.1'
const port = Number(args.find((a) => a.startsWith('--port='))?.split('=')[1]) || 4710
const showPresets = args.includes('--presets')
const showParams = args.includes('--params')
const watch = args.includes('--watch')

const client = new UAClient({ host, port, log: () => {} })
const fail = setTimeout(() => {
	console.error(`Could not reach the UA Mixer Engine at ${host}:${port}. Is UAD Console installed and started once?`)
	process.exit(1)
}, 6000)

client.on('connected', async () => {
	clearTimeout(fail)
	try {
		const { devices, channels, slots } = await discover(client, {})
		const version = await client.get('/Version').catch(() => null)
		console.log(`UA Mixer Engine ${version?.value ?? ''} at ${host}:${port}`)
		for (const d of devices) console.log(`  device ${d.index}: ${d.name} ${d.online ? '(online)' : '(OFFLINE)'}`)
		console.log(`  ${channels.length} channels, ${slots.length} plugin slots\n`)

		const chById = new Map(channels.map((c) => [c.id, c]))
		const state = new Map()
		await Promise.all(
			slots.map(async (s) => {
				const node = await client.get(s.path).catch(() => null)
				const p = node?.properties || {}
				state.set(s.id, {
					effect: p.EffectName?.value || '',
					preset: p.Preset?.value ?? '',
					power: p.Power?.value,
				})
			}),
		)

		const catalog = new PluginCatalog(client)
		let loaded = 0
		for (const s of slots) {
			const st = state.get(s.id)
			if (!st?.effect) continue
			loaded++
			const ch = chById.get(s.channelId)
			console.log(
				`${s.id.padEnd(18)} ${devices.find((d) => d.index === ch.device)?.name} › ${ch.name} › ${s.slotLabel}: ` +
					`${st.effect} | preset "${st.preset}" | ${st.power ? 'ON' : 'OFF'}`,
			)
			if (showParams) {
				const params = await fetchParams(client, s, () => false)
				if (!params) console.log('      (no parameters exposed)')
				else
					for (const p of params)
						console.log(
							`      ${`${s.id}|${p.name}`.padEnd(40)} ${String(toPercent(p.norm)).padStart(6)} %  "${p.text}"` +
								(p.steps ? `  [${p.steps.join(' / ')}]` : ''),
						)
			}
			if (showPresets) {
				const list = await catalog.presetsFor(st.effect).catch(() => null)
				if (!list) console.log('      (engine lists no presets)')
				else for (const p of list) console.log(`      ${p.path}`)
			}
		}
		if (!loaded) console.log('No plugins loaded in any slot.')

		if (!watch) {
			client.destroy()
			process.exit(0)
		}

		console.log('\nWatching for changes (Ctrl+C to stop)…')
		const byPath = new Map()
		for (const s of slots) {
			for (const prop of ['EffectName', 'Preset', 'Power']) {
				byPath.set(`${s.path}/${prop}/value`, `${s.id} ${prop}`)
				client.subscribe(`${s.path}/${prop}`)
			}
			if (showParams && state.get(s.id)?.effect) {
				const params = (await fetchParams(client, s, () => false)) || []
				for (const p of params) {
					for (const prop of ['NormalizedValue', 'StringValue']) {
						byPath.set(`${p.path}/${prop}/value`, `${s.id}|${p.name} ${prop}`)
						client.subscribe(`${p.path}/${prop}`)
					}
				}
			}
		}
		let primed = false
		setTimeout(() => (primed = true), 1500) // skip the initial value burst
		client.on('message', (path, data) => {
			const label = byPath.get(path)
			if (label && primed) console.log(`${new Date().toLocaleTimeString()}  ${label} = ${JSON.stringify(data)}`)
		})
	} catch (e) {
		console.error('Probe failed:', e.message)
		process.exit(1)
	}
})
client.start()
