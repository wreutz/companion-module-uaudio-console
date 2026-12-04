// End-to-end tests of the module against the mock engine (no Companion, no Apollo needed).
// Run with `npm test` (loads test/support/register.mjs, which swaps in a stand-in for @companion-module/base).
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startMockEngine, sampleTree, addParams } from './mock-engine.js'
import { wait, until } from './support/helpers.js'
import Instance from '../src/main.js'

const LX = '/devices/1/inputs/0/effects/2'

function treeWithLexicon() {
	const nodes = sampleTree()
	Object.assign(nodes[LX].properties, {
		EffectName: { type: 'string', value: 'UAD Lexicon 480L' },
		Preset: { type: 'string', value: '' },
		Power: { type: 'bool', value: true },
	})
	addParams(nodes, LX, [
		['Pre Delay', 0.1, 200, 'ms'],
		['RT Mid', 0.3, 10, 's'],
		['Program', 0, 0, '', ['Hall A', 'Plate', 'Room']],
	])
	return nodes
}

describe('module against the mock engine', () => {
	let engine, inst, nodes
	const act = (id, options = {}) => inst.actionDefs[id].callback({ options })
	const fb = (id, options = {}) => inst.feedbackDefs[id].callback({ options })
	/** someone moves a knob in UAD Console */
	const consoleMove = (slotPath, i, v, text) => {
		engine.change(`${slotPath}/parameters/${i}/NormalizedValue`, v)
		engine.change(`${slotPath}/parameters/${i}/StringValue`, text)
	}

	before(async () => {
		nodes = treeWithLexicon()
		engine = await startMockEngine(nodes)
		inst = new Instance()
		await inst.init({ host: '127.0.0.1', port: engine.port, hoverEnabled: false, trackParams: true, touchTurn: true })
		await until(() => inst.status.at(-1)?.[0] === 'ok', 5000, 'connection')
		await until(() => inst.paramChoices().length >= 7, 5000, 'parameters')
		await wait(700) // let initial subscription pushes settle
	})

	after(async () => {
		await inst.destroy()
		await engine.close()
	})

	it('discovers both units and the loaded plugins', () => {
		const choices = inst.actionDefs.set_power.options[0].choices.map((c) => c.id)
		assert.deepEqual(choices.sort(), ['d0:in0:s1', 'd1:in0:s2', 'd1:in1:s0'])
		assert.equal(inst.vars.d1_in0_s2_plugin, 'Lexicon 480L')
		assert.equal(inst.vars.d0_in0_s1_p_peak_reduction, '40')
	})

	it('switches plugins on and off with feedback', async () => {
		act('set_power', { slot: 'd1:in1:s0', mode: 'toggle' })
		await until(() => inst.vars.d1_in1_s0_power === 'ON')
		assert.equal(fb('plugin_power', { slot: 'd1:in1:s0' }), true)
		act('set_power', { slot: 'd1:in1:s0', mode: 'off' })
		await until(() => inst.vars.d1_in1_s0_power === 'OFF')
	})

	it('recalls and steps presets, refuses unknown ones', async () => {
		await act('recall_preset', { slot: 'd0:in0:s1', preset: 'Lead Vocal' })
		await until(() => inst.vars.d0_in0_s1_preset === 'Lead Vocal')
		assert.equal(fb('preset_active', { slot: 'd0:in0:s1', preset: 'Some Artist/Lead Vocal' }), true)
		await act('step_preset', { slot: 'd0:in0:s1', direction: 'next', wrap: true })
		await until(() => inst.vars.d0_in0_s1_preset === 'Default')
		const n = engine.log.length
		await act('recall_preset', { slot: 'd0:in0:s1', preset: 'Nope' })
		assert.ok(!engine.log.slice(n).some((l) => l.startsWith('set')))
	})

	it('sets, adjusts and switches parameters', async () => {
		act('param_set', { param: 'd0:in0:s1|Gain', value: '70' })
		await until(() => inst.vars.d0_in0_s1_p_gain === '70')
		for (let i = 0; i < 5; i++) act('param_adjust', { param: 'd0:in0:s1|Gain', delta: 2 })
		await until(() => inst.vars.d0_in0_s1_p_gain === '80')
		act('param_adjust', { param: 'd0:in0:s1|Gain', delta: -10 })
		await until(() => inst.vars.d0_in0_s1_p_gain === '70')
		act('param_set', { param: `d1:in0:s2|Program`, value: 'plate' })
		await until(() => inst.vars.d1_in0_s2_p_program === 'Plate')
		act('param_step', { param: `d1:in0:s2|Program`, direction: 'prev', wrap: true })
		await until(() => inst.vars.d1_in0_s2_p_program === 'Hall A')
	})

	it('touch & turn follows the knob moved in Console', async () => {
		await wait(700) // a preset was recalled above; knob changes right after a recall are ignored on purpose
		consoleMove(LX, 0, 0.2, '40 ms')
		await until(() => inst.vars.focus_param === 'Pre Delay', 3000, 'focus')
		for (let i = 0; i < 5; i++) act('focus_adjust', { delta: 1 })
		await until(() => inst.vars.focus_value === '50 ms')
		await wait(300)
		assert.equal(inst.vars.focus_param, 'Pre Delay', "the module's own writes must not move the selection")
		// a preset recall (many parameters at once) is ignored
		consoleMove(LX, 0, 0.3, '60 ms')
		consoleMove(LX, 1, 0.6, '6 s')
		consoleMove(LX, 2, 1, 'Room')
		await wait(400)
		assert.equal(inst.vars.focus_param, 'Pre Delay')
		// locked: other knobs don't take over
		act('focus_lock', { mode: 'lock' })
		consoleMove(LX, 1, 0.7, '7 s')
		await wait(400)
		assert.equal(inst.vars.focus_param, 'Pre Delay')
		act('focus_lock', { mode: 'unlock' })
		consoleMove(LX, 1, 0.8, '8 s')
		await until(() => inst.vars.focus_param === 'RT Mid')
	})

	it('builds valid presets, each ending with the disabled check', () => {
		for (const [id, p] of Object.entries(inst.presetDefs)) {
			const entities = [
				...p.feedbacks.map((f) => ['feedback', f.feedbackId, f.options]),
				...p.localVariables.filter((l) => l.variableType === 'feedback').map((l) => ['feedback', l.feedbackId, l.options]),
				...Object.values(p.steps[0])
					.flat()
					.map((a) => ['action', a.actionId, a.options]),
			]
			for (const [kind, defId, options] of entities) {
				if (defId.startsWith('internal:')) continue // Companion's own, checked below
				const def = (kind === 'feedback' ? inst.feedbackDefs : inst.actionDefs)[defId]
				assert.ok(def, `${id}: unknown ${kind} ${defId}`)
				for (const key of Object.keys(options))
					assert.ok(def.options.some((o) => o.id === key), `${id}: ${defId} has no option ${key}`)
			}
			const last = p.feedbacks.at(-1)
			assert.equal(last.feedbackId, 'internal:checkExpression', `${id}: disabled check must be last`)
			// prefix = our label; never `internal:` (Companion would rewrite it to our label anyway)
			assert.equal(
				last.options.expression,
				id === 'hover_turn' ? '$(uad-console:running) != true' : '$(uad-console:connected) != true',
			)
			assert.deepEqual(last.style, { bgcolor: 0x4a4a4a, color: 0xd8d8d8, text: '⚠\ndisabled', size: 'auto' })
			assert.ok(!p.feedbacks.some((f) => f.feedbackId === 'disabled'))
		}
		for (const section of inst.presetStructure)
			for (const group of section.definitions)
				if (typeof group === 'object' && group.type === 'template') assert.ok(inst.presetDefs[group.presetId])
	})

	it('sets the variables the disabled check reads', async () => {
		assert.equal(inst.vars.running, true)
		assert.equal(inst.vars.connected, true)
		engine.dropClients()
		await until(() => inst.vars.connected === false, 3000, 'connected = false')
		assert.equal(inst.vars.running, true)
		await until(() => inst.status.at(-1)?.[0] === 'ok', 8000, 'reconnect')
		await until(() => inst.vars.connected === true, 3000, 'connected = true')
	})

	it('uses the new connection label after a rename', async () => {
		const stub = Object.getPrototypeOf(Object.getPrototypeOf(inst))
		const desc = Object.getOwnPropertyDescriptor(stub, 'label')
		Object.defineProperty(inst, 'label', { get: () => 'apollo', configurable: true })
		try {
			await inst.configUpdated({ ...inst.config })
			const exprs = Object.values(inst.presetDefs).map((p) => p.feedbacks.at(-1).options.expression)
			assert.ok(exprs.every((e) => e.startsWith('$(apollo:')))
		} finally {
			delete inst.label
			assert.ok(desc)
			await inst.configUpdated({ ...inst.config })
		}
	})

	it('serves the overview page and selects a parameter by tap', async () => {
		await until(() => inst.paramChoices().length >= 7, 5000, 'parameters after reconnect')
		const page = await inst.handleHttpRequest({ path: '/', method: 'GET', query: {}, baseUrl: '/instance/uad-console' })
		assert.equal(page.status, 200)
		assert.match(page.body, /<title>/)
		const r = await inst.handleHttpRequest({ path: '/focus', method: 'POST', query: { param: 'd0:in0:s1|Gain' } })
		assert.equal(JSON.parse(r.body).ok, true)
		const data = JSON.parse((await inst.handleHttpRequest({ path: '/data.json', method: 'GET', query: {} })).body)
		assert.equal(data.focus, 'd0:in0:s1|Gain')
	})
})
