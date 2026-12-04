// Runs without Companion or an Apollo: `npm test`
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { startMockEngine, sampleTree } from './mock-engine.js'
import { UAClient } from '../src/ua-client.js'
import { discover, flattenPresets } from '../src/discovery.js'
import { PluginCatalog } from '../src/catalog.js'
import { presetMatches, resolvePreset } from '../src/util.js'

async function connect(engine) {
	const client = new UAClient({ host: '127.0.0.1', port: engine.port })
	client.start()
	await once(client, 'connected')
	return client
}

test('discovers both Apollos, inserts and Unison slots', async () => {
	const engine = await startMockEngine(sampleTree())
	const client = await connect(engine)
	const { devices, channels, slots } = await discover(client)
	assert.deepEqual(
		devices.map((d) => d.name),
		['Apollo x16D', 'Apollo Twin X'],
	)
	assert.equal(channels.length, 5)
	// 5 inputs x 4 inserts + 4 Unison slots (inputs 0-1 on each device)
	assert.equal(slots.length, 24)
	assert.ok(slots.find((s) => s.id === 'd0:in0:unison' && s.path === '/devices/0/inputs/0/preamps/0/effects/0'))
	assert.ok(slots.find((s) => s.id === 'd1:in1:s0' && s.path === '/devices/1/inputs/1/effects/0'))
	client.destroy()
	await engine.close()
})

test('subscribe gives initial value, set is acked and pushed', async () => {
	const engine = await startMockEngine(sampleTree())
	const client = await connect(engine)
	const seen = []
	client.on('message', (path, data) => seen.push([path, data]))
	client.subscribe('/devices/0/inputs/0/effects/1/Power')
	await new Promise((r) => setTimeout(r, 50))
	assert.deepEqual(seen.at(-1), ['/devices/0/inputs/0/effects/1/Power/value', true])

	client.set('/devices/0/inputs/0/effects/1/Power', false)
	await new Promise((r) => setTimeout(r, 50))
	assert.deepEqual(seen.at(-1), ['/devices/0/inputs/0/effects/1/Power/value', false])
	assert.ok(engine.log.includes('set /devices/0/inputs/0/effects/1/Power/value false'))

	engine.change('/devices/0/inputs/0/effects/1/Preset', 'Gentle') // someone used Console
	client.subscribe('/devices/0/inputs/0/effects/1/Preset')
	await new Promise((r) => setTimeout(r, 50))
	assert.deepEqual(seen.at(-1), ['/devices/0/inputs/0/effects/1/Preset/value', 'Gentle'])
	client.destroy()
	await engine.close()
})

test('get rejects on engine error and frames split across reads work', async () => {
	const engine = await startMockEngine(sampleTree())
	const client = await connect(engine)
	await assert.rejects(client.get('/nope'), /Unable to resolve/)
	// feed a frame in pieces directly
	const got = client.get('/x/y')
	const frame = Buffer.from(JSON.stringify({ path: '/x/y', data: { ok: 'ü' } }) + '\0')
	client.socket.emit('data', frame.subarray(0, 10))
	client.socket.emit('data', frame.subarray(10))
	assert.deepEqual(await got, { ok: 'ü' })
	client.destroy()
	await engine.close()
})

test('preset catalog flattens folders and resolves names', async () => {
	const engine = await startMockEngine(sampleTree())
	const client = await connect(engine)
	const catalog = new PluginCatalog(client)
	const list = await catalog.presetsFor('UAD Teletronix LA-2A Silver')
	assert.deepEqual(
		list.map((p) => p.path),
		['Default', 'Gentle', 'Some Artist/Lead Vocal'],
	)
	assert.equal(resolvePreset(list, 'Lead Vocal').path, 'Some Artist/Lead Vocal')
	assert.equal(resolvePreset(list, 'Some Artist/Lead Vocal').name, 'Lead Vocal')
	assert.equal(await catalog.presetsFor('UAD Not Installed'), null)
	client.destroy()
	await engine.close()
})

test('preset matching', () => {
	assert.ok(presetMatches('Lead Vocal', 'Some Artist/Lead Vocal'))
	assert.ok(presetMatches('Some Artist/Lead Vocal', 'Lead Vocal'))
	assert.ok(!presetMatches('Other/Lead Vocal', 'Some Artist/Lead Vocal'))
	assert.ok(!presetMatches('', 'Default'))
	assert.ok(!presetMatches('Default', ''))
	assert.deepEqual(flattenPresets([null, 'A', { value: 'F', type: 'folder', children: [] }]), [{ name: 'A', path: 'A' }])
})

test('reconnects after the engine drops the connection', async () => {
	const engine = await startMockEngine(sampleTree())
	const client = await connect(engine)
	const disconnected = once(client, 'disconnected')
	engine.dropClients()
	await disconnected
	await once(client, 'connected')
	assert.ok(client.connected)
	client.destroy()
	await engine.close()
})
