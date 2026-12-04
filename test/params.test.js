import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { startMockEngine, sampleTree } from './mock-engine.js'
import { UAClient } from '../src/ua-client.js'
import { fetchParams, findParam, parseTarget, paramKey, normToStep, stepToNorm, splitParamChoice } from '../src/params.js'

test('parameter keys and choice ids', () => {
	assert.equal(paramKey('Pre Delay'), 'pre_delay')
	assert.equal(paramKey('Comp/Limit'), 'comp_limit')
	assert.equal(paramKey('St.Width'), 'st_width')
	assert.deepEqual(splitParamChoice('d0:in3:s1|Pre Delay'), ['d0:in3:s1', 'Pre Delay'])
	assert.deepEqual(splitParamChoice('d0:in3:s1|A|B'), ['d0:in3:s1', 'A|B'])
})

test('value parsing', () => {
	const knob = { steps: null }
	assert.deepEqual(parseTarget(knob, '25'), { norm: 0.25 })
	assert.deepEqual(parseTarget(knob, '12.5 %'), { norm: 0.125 })
	assert.deepEqual(parseTarget(knob, '150'), { norm: 1 })
	assert.deepEqual(parseTarget(knob, 'n0.3'), { norm: 0.3 })
	assert.ok('error' in parseTarget(knob, 'loud'))
	const sw = { steps: ['Hall', 'Plate', 'Room'] }
	assert.deepEqual(parseTarget(sw, 'plate'), { norm: 0.5 })
	assert.equal(normToStep(0.49, 3), 1)
	assert.equal(stepToNorm(2, 3), 1)
})

test('reads parameters of a loaded plugin', async () => {
	const engine = await startMockEngine(sampleTree())
	const client = new UAClient({ host: '127.0.0.1', port: engine.port })
	client.start()
	await once(client, 'connected')
	const slot = { path: '/devices/0/inputs/0/effects/1', params: null }
	slot.params = await fetchParams(client, slot, () => false)
	assert.deepEqual(
		slot.params.map((p) => [p.name, p.key, p.text, p.steps]),
		[
			['Peak Reduction', 'peak_reduction', '40', null],
			['Gain', 'gain', '50', null],
			['Comp/Limit', 'comp_limit', 'Comp', ['Comp', 'Limit']],
		],
	)
	assert.equal(findParam(slot, 'peak reduction').index, '0')
	assert.equal(findParam(slot, '#2').name, 'Comp/Limit')
	assert.equal(findParam(slot, 'nope'), null)
	client.destroy()
	await engine.close()
})

test('button text formats', async () => {
	const { renderFormat } = await import('../src/presets.js')
	const self = {
		channels: new Map([['d0:in2', { device: 0, kind: 'input', index: 2, name: 'VOX' }]]),
		devices: new Map([[0, { name: 'Apollo x16D' }]]),
	}
	const slot = { id: 'd0:in2:s1', channelId: 'd0:in2', slotLabel: 'Slot 1', effectName: 'UAD Lexicon 480L', preset: 'Hall', power: true }
	assert.equal(renderFormat(self, '{plugin}\\n{channel} {slot}', slot), 'Lexicon 480L\nVOX Slot 1')
	assert.equal(renderFormat(self, '{device} {state} {preset} {unknown}', slot), 'Apollo x16D ON Hall {unknown}')
	assert.equal(renderFormat(self, '{plugin}\\n{preset}', { ...slot, effectName: '' }), '—')
	assert.equal(renderFormat(self, '{param}: {value} ({percent})', slot, { name: 'Pre Delay', text: '20 ms', norm: 0.1 }), 'Pre Delay: 20 ms (10%)')
})
