// Hover & turn: the module side, against stand-ins for the menu bar app and the command-line helper.
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { startMockEngine, sampleTree, addParams } from './mock-engine.js'
import { wait, until, createFakeHoverApp } from './support/helpers.js'
import Instance from '../src/main.js'

process.env.UAD_HOVER_ALLOW_ANY_OS = '1' // the stand-ins run on any OS
const FAKE_HELPER = fileURLToPath(new URL('./support/fake-helper.mjs', import.meta.url))
const LX = '/devices/1/inputs/0/effects/2'

describe('hover & turn via the menu bar app', () => {
	let engine, inst, nodes, app, port
	const act = (id, options = {}) => inst.actionDefs[id].callback({ options })
	const fb = (id, options = {}) => inst.feedbackDefs[id].callback({ options })

	before(async () => {
		nodes = sampleTree()
		Object.assign(nodes[LX].properties, {
			EffectName: { type: 'string', value: 'UAD Lexicon 480L' },
			Preset: { type: 'string', value: '' },
			Power: { type: 'bool', value: true },
		})
		addParams(nodes, LX, [['Pre Delay', 0.1, 200, 'ms']])
		engine = await startMockEngine(nodes)
		app = createFakeHoverApp()
		// every drag of 4 px moves Pre Delay by 4/200, like dragging the knob in Console
		app.onDrag = (d) => {
			const p = nodes[`${LX}/parameters/0`].properties
			const v = Math.min(1, Math.max(0, p.NormalizedValue.value + (d.steps * (d.fine ? 1 : 4)) / 200))
			engine.change(`${LX}/parameters/0/NormalizedValue`, v)
			engine.change(`${LX}/parameters/0/StringValue`, `${Math.round(v * 200)} ms`)
		}
		await app.start() // reserve a free port ...
		port = app.port
		await app.stop() // ... but begin with the app not running
		inst = new Instance()
		await inst.init({
			host: '127.0.0.1',
			port: engine.port,
			trackParams: true,
			hoverPort: port,
			hoverPx: 4,
			hoverFinePx: 1,
			hoverFineMod: 'shift',
		})
		await until(() => inst.status.at(-1)?.[0] === 'ok', 5000, 'connection')
		await until(() => inst.paramChoices().length >= 4, 5000, 'parameters')
		await wait(700)
	})

	after(async () => {
		await inst.destroy()
		await engine.close()
		if (app.server?.listening) await app.stop()
	})

	it('stays quiet while the app is not running and hints once on use', async () => {
		await until(() => inst.vars.hover_status === 'app not running', 4000, 'status')
		assert.deepEqual(
			inst.logs.filter((l) => /^(warn|error)/.test(l)),
			[],
		)
		for (let i = 0; i < 5; i++) act('hover_turn', { delta: 1 })
		assert.equal(inst.logs.filter((l) => l.includes('menu bar app. Install it')).length, 1)
	})

	it('finds the app when it starts and sends the settings', async () => {
		await app.start(port)
		await until(() => inst.vars.hover_status === 'ready', 5000, 'ready')
		assert.deepEqual(app.configs.at(-1), { px: 4, finePx: 1, fineMod: 'shift', allow: 'UAD Console|com\\.uaudio' })
	})

	it('turns right and left, shows the turned parameter', async () => {
		for (let i = 0; i < 5; i++) act('hover_turn', { delta: 1 })
		await until(() => inst.vars.focus_value === '40 ms', 3000, 'turn right')
		assert.equal(inst.vars.focus_param, 'Pre Delay')
		for (let i = 0; i < 2; i++) act('hover_turn', { delta: -1 })
		await until(() => inst.vars.focus_value === '32 ms', 3000, 'turn left')
		await until(() => inst.vars.hover_last_turn === '-1')
		act('hover_fine', { mode: 'on' })
		await wait(50)
		act('hover_turn', { delta: -1 })
		await until(() => app.drags.at(-1).fine === true && app.drags.at(-1).steps === -1)
		act('hover_fine', { mode: 'off' })
	})

	it('reports when the pointer is over another app', async () => {
		app.pointerApp = 'Safari'
		await wait(400)
		act('hover_turn', { delta: 1 })
		await until(() => inst.vars.hover_blocked === 'Safari')
		app.pointerApp = 'UAD Console'
	})

	it('shows "disabled" when switched off in the app, red when the permission is missing', async () => {
		app.broadcast({ event: 'ready', trusted: true, enabled: false })
		await until(() => inst.vars.hover_status === 'disabled in menu bar app')
		assert.equal(fb('disabled', { what: 'hover' }), true)
		app.broadcast({ event: 'ready', trusted: false, enabled: true })
		await until(() => inst.vars.hover_status === 'needs Accessibility permission')
		assert.equal(fb('disabled', { what: 'hover' }), false)
		assert.equal(fb('hover_ready'), false)
		app.broadcast({ event: 'ready', trusted: true, enabled: true })
		await until(() => inst.vars.hover_status === 'ready')
	})

	it('reconnects when the app quits and comes back', async () => {
		await app.stop()
		await until(() => inst.vars.hover_status === 'app not running', 4000, 'gone')
		await app.start(port)
		await until(() => inst.vars.hover_status === 'ready', 5000, 'back')
		const n = app.drags.length
		act('hover_turn', { delta: 1 })
		await until(() => app.drags.length > n)
	})

	it('resends settings when they change in Companion', async () => {
		await inst.configUpdated({ ...inst.config, hoverPx: 6 })
		await until(() => app.configs.at(-1)?.px === 6, 5000, 'new settings')
	})

	it('shows "disabled" when switched off in the connection settings', async () => {
		await inst.configUpdated({ ...inst.config, hoverEnabled: false })
		await until(() => inst.vars.hover_status === 'off')
		assert.equal(fb('disabled', { what: 'hover' }), true)
		await inst.configUpdated({ ...inst.config, hoverEnabled: true })
		await until(() => inst.vars.hover_status === 'ready', 5000, 'on again')
		assert.equal(fb('disabled', { what: 'hover' }), false)
	})
})

describe('hover & turn via the command-line helper', () => {
	let engine, inst

	before(async () => {
		engine = await startMockEngine(sampleTree())
		inst = new Instance()
		await inst.init({ host: '127.0.0.1', port: engine.port, hoverMode: 'cli', hoverHelperPath: FAKE_HELPER })
		await until(() => inst.status.at(-1)?.[0] === 'ok', 5000, 'connection')
	})

	after(async () => {
		await inst.destroy()
		await engine.close()
	})

	it('starts the helper and sends turns', async () => {
		await until(() => inst.vars.hover_status === 'ready', 4000, 'helper ready')
		let drags = 0
		inst.hover.on('drag', () => drags++)
		inst.actionDefs.hover_turn.callback({ options: { delta: -1 } })
		await until(() => drags === 1, 3000, 'drag')
	})

	it('is quiet without the helper', async () => {
		inst.logs.length = 0
		await inst.configUpdated({ ...inst.config, hoverHelperPath: '/nonexistent/uad-touch-helper' })
		await until(() => inst.vars.hover_status === 'helper not built')
		assert.deepEqual(
			inst.logs.filter((l) => /^(warn|error)/.test(l)),
			[],
		)
		const fields = inst.getConfigFields()
		assert.equal(fields.find((f) => f.id === 'hoverHelperPath').isVisibleExpression, "$(options:hoverMode) == 'cli'")
	})
})
