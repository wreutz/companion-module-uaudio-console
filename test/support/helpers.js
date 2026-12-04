import net from 'node:net'

export const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/** Poll until fn() is true (variables and feedbacks are batched, so most checks need this). */
export async function until(fn, ms = 5000, what = 'condition') {
	const t = Date.now()
	while (!fn()) {
		if (Date.now() - t > ms) throw new Error(`timeout waiting for ${what}`)
		await wait(20)
	}
}

/**
 * A stand-in for the "UAD Hover & Turn" menu bar app: same line protocol over TCP.
 * Turns are recorded in `drags`; `onDrag` lets a test move a knob in the mock engine.
 */
export function createFakeHoverApp() {
	const app = {
		trusted: true,
		enabled: true,
		pointerApp: 'UAD Console',
		configs: [],
		drags: [],
		sockets: new Set(),
		server: null,
		port: 0,
		onDrag: null,
		start(port = 0) {
			return new Promise((resolve) => {
				app.server = net.createServer((s) => {
					app.sockets.add(s)
					s.on('close', () => app.sockets.delete(s))
					s.on('error', () => {})
					const out = (o) => s.write(JSON.stringify(o) + '\n')
					out({ event: 'ready', trusted: app.trusted, enabled: app.enabled, app: 'UAD Hover & Turn' })
					let buf = ''
					let grabbing = false
					let timer
					s.setEncoding('utf8')
					s.on('data', (d) => {
						buf += d
						let i
						while ((i = buf.indexOf('\n')) >= 0) {
							const line = buf.slice(0, i)
							buf = buf.slice(i + 1)
							if (line.startsWith('config ')) {
								app.configs.push(JSON.parse(line.slice(7)))
								continue
							}
							const [cmd, steps, mode] = line.split(' ')
							if (cmd !== 'turn') continue
							if (!app.enabled) {
								out({ event: 'blocked', reason: 'switched off in the menu bar app' })
								continue
							}
							if (!app.trusted) {
								out({ event: 'error', code: 'permission', message: 'Accessibility permission missing' })
								continue
							}
							if (!grabbing) {
								if (!/UAD Console/.test(app.pointerApp)) {
									out({ event: 'blocked', reason: 'pointer is not over UAD Console', app: app.pointerApp })
									continue
								}
								grabbing = true
								out({ event: 'grab', app: app.pointerApp })
							}
							const drag = { steps: Number(steps), fine: mode === 'fine' }
							app.drags.push(drag)
							app.onDrag?.(drag)
							clearTimeout(timer)
							timer = setTimeout(() => (grabbing = false), 300)
						}
					})
				})
				app.server.listen(port, '127.0.0.1', () => {
					app.port = app.server.address().port
					resolve()
				})
			})
		},
		broadcast(o) {
			for (const s of app.sockets) s.write(JSON.stringify(o) + '\n')
		},
		stop() {
			return new Promise((r) => {
				for (const s of app.sockets) s.destroy()
				app.server.close(() => r())
			})
		},
	}
	return app
}
