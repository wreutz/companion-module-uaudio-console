// Hover & turn: turns the control under the mouse pointer (macOS).
// Two ways to reach the part that posts mouse events (Node can't):
//   HoverAppClient — the "UAD Hover & Turn" menu bar app (helper/app), recommended
//   HoverHelper    — the command-line helper (helper/uad-touch-helper), started by Companion
// The helper is a separate small program because Node can't post mouse events on macOS.

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'
import net from 'node:net'

export const DEFAULT_HELPER_PATH = path.join(
	path.dirname(fileURLToPath(import.meta.url)),
	'..',
	'helper',
	'uad-touch-helper',
)

export class HoverHelper extends EventEmitter {
	/**
	 * @param {{path?: string, args?: string[], log?: Function}} opts
	 */
	constructor(opts) {
		super()
		this.path = opts.path || DEFAULT_HELPER_PATH
		this.args = opts.args || []
		this.log = opts.log || (() => {})
		this.proc = null
		this.stopped = false
		this.restartDelay = 1000
		this.restartTimer = null
		this.status = 'starting'
		this.trusted = null
		this.buf = ''
	}

	start() {
		this.stopped = false
		if (process.platform !== 'darwin' && !process.env.UAD_HOVER_ALLOW_ANY_OS) {
			this.#setStatus('needs macOS')
			return
		}
		if (!existsSync(this.path)) {
			// optional feature: stay quiet here, the module explains it when hover & turn is actually used
			this.#setStatus('helper not built')
			this.log('debug', `Hover & turn: no helper at ${this.path}`)
			return
		}
		let proc
		try {
			proc = spawn(this.path, this.args, { stdio: ['pipe', 'pipe', 'pipe'] })
		} catch (e) {
			this.#setStatus('helper failed to start')
			this.log('error', `Hover & turn: cannot start helper: ${e.message}`)
			return
		}
		this.proc = proc
		this.buf = ''
		proc.stdout.setEncoding('utf8')
		proc.stdout.on('data', (chunk) => {
			this.buf += chunk
			let i
			while ((i = this.buf.indexOf('\n')) >= 0) {
				const line = this.buf.slice(0, i).trim()
				this.buf = this.buf.slice(i + 1)
				if (line) this.#onLine(line)
			}
		})
		proc.stderr.setEncoding('utf8')
		proc.stderr.on('data', (d) => this.log('debug', `Hover helper: ${String(d).trim()}`))
		proc.on('error', (e) => {
			this.log('error', `Hover & turn helper: ${e.message}`)
		})
		proc.on('exit', (code, signal) => {
			if (this.proc === proc) this.proc = null
			if (this.stopped) return
			this.#setStatus('helper stopped')
			this.log('warn', `Hover & turn helper exited (${signal || code}), restarting`)
			clearTimeout(this.restartTimer)
			this.restartTimer = setTimeout(() => this.start(), this.restartDelay)
			this.restartDelay = Math.min(this.restartDelay * 2, 30000)
		})
		proc.stdin.on('error', () => {}) // EPIPE when it just died; 'exit' handles it
	}

	stop() {
		this.stopped = true
		clearTimeout(this.restartTimer)
		const proc = this.proc
		this.proc = null
		if (proc) {
			try {
				proc.stdin.write('quit\n')
				proc.stdin.end()
			} catch (e) {
				// already gone
			}
			setTimeout(() => {
				if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGTERM')
			}, 500)
		}
		this.removeAllListeners()
	}

	#send(line) {
		if (!this.proc?.stdin?.writable) return false
		this.proc.stdin.write(line + '\n')
		return true
	}

	/** steps: + = up/clockwise. Several calls in a row form one drag. */
	turn(steps, fine) {
		const n = Number(steps)
		if (!Number.isFinite(n) || n === 0) return false
		return this.#send(`turn ${n} ${fine ? 'fine' : 'normal'}`)
	}

	where() {
		return this.#send('where')
	}

	#setStatus(status) {
		if (status === this.status) return
		this.status = status
		this.emit('status', status)
	}

	#onLine(line) {
		let msg
		try {
			msg = JSON.parse(line)
		} catch (e) {
			this.log('debug', `Hover helper: ${line}`)
			return
		}
		switch (msg.event) {
			case 'ready':
			case 'pong':
				this.trusted = !!msg.trusted
				this.restartDelay = 1000
				this.#setStatus(msg.trusted ? 'ready' : 'needs Accessibility permission')
				if (!msg.trusted)
					this.log(
						'warn',
						'Hover & turn: allow Companion in System Settings → Privacy & Security → Accessibility, then restart this connection',
					)
				break
			case 'grab':
				this.#setStatus('ready')
				this.emit('grab', msg)
				break
			case 'blocked':
				this.emit('blocked', msg)
				break
			case 'error':
				if (msg.code === 'permission') this.#setStatus('needs Accessibility permission')
				this.log('warn', `Hover & turn: ${msg.message}`)
				break
			default:
				this.emit(msg.event, msg)
		}
	}
}

/**
 * Client for the "UAD Hover & Turn" menu bar app (helper/app), which listens on 127.0.0.1.
 * Same commands and answers as the command-line helper; settings go over as a "config" line.
 */
export class HoverAppClient extends EventEmitter {
	/**
	 * @param {{host?: string, port?: number, config?: object, log?: Function}} opts
	 */
	constructor(opts) {
		super()
		this.host = opts.host || '127.0.0.1'
		this.port = Number(opts.port) || 47210
		this.config = opts.config || {}
		this.log = opts.log || (() => {})
		this.socket = null
		this.stopped = false
		this.retryTimer = null
		this.status = 'starting'
		this.trusted = null
		this.buf = ''
		this.wasConnected = false
	}

	start() {
		this.stopped = false
		if (process.platform !== 'darwin' && !process.env.UAD_HOVER_ALLOW_ANY_OS) {
			this.#setStatus('needs macOS')
			return
		}
		this.#connect()
	}

	#connect() {
		if (this.stopped) return
		const socket = net.createConnection({ host: this.host, port: this.port })
		this.socket = socket
		socket.setNoDelay(true)
		socket.setEncoding('utf8')
		socket.on('connect', () => {
			this.buf = ''
			this.wasConnected = true
			this.log('info', `Hover & turn: connected to the menu bar app on port ${this.port}`)
			socket.write(`config ${JSON.stringify(this.config)}\n`)
		})
		socket.on('data', (chunk) => {
			this.buf += chunk
			if (this.buf.length > 1_000_000) this.buf = ''
			let i
			while ((i = this.buf.indexOf('\n')) >= 0) {
				const line = this.buf.slice(0, i).trim()
				this.buf = this.buf.slice(i + 1)
				if (line) this.#onLine(line)
			}
		})
		socket.on('error', () => {}) // 'close' follows
		socket.on('close', () => {
			if (this.socket === socket) this.socket = null
			if (this.stopped) return
			if (this.wasConnected) {
				this.wasConnected = false
				this.log('info', 'Hover & turn: menu bar app closed')
			}
			// optional feature: quiet retries while the app isn't running
			this.#setStatus('app not running')
			clearTimeout(this.retryTimer)
			this.retryTimer = setTimeout(() => this.#connect(), 2000)
		})
	}

	stop() {
		this.stopped = true
		clearTimeout(this.retryTimer)
		if (this.socket) {
			try {
				this.socket.end('release\n')
			} catch (e) {
				// gone
			}
			this.socket.destroy()
			this.socket = null
		}
		this.removeAllListeners()
	}

	#send(line) {
		if (!this.socket || this.socket.destroyed || this.socket.connecting) return false
		this.socket.write(line + '\n')
		return true
	}

	turn(steps, fine) {
		const n = Number(steps)
		if (!Number.isFinite(n) || n === 0) return false
		return this.#send(`turn ${n} ${fine ? 'fine' : 'normal'}`)
	}

	where() {
		return this.#send('where')
	}

	#setStatus(status) {
		if (status === this.status) return
		this.status = status
		this.emit('status', status)
	}

	#onLine(line) {
		let msg
		try {
			msg = JSON.parse(line)
		} catch (e) {
			return
		}
		switch (msg.event) {
			case 'ready':
			case 'pong':
				this.trusted = !!msg.trusted
				if (msg.enabled === false) this.#setStatus('disabled in menu bar app')
				else if (!msg.trusted) {
					if (this.status !== 'needs Accessibility permission')
						this.log(
							'warn',
							'Hover & turn: allow "UAD Hover & Turn" in System Settings → Privacy & Security → Accessibility (or use its menu bar icon)',
						)
					this.#setStatus('needs Accessibility permission')
				} else this.#setStatus('ready')
				break
			case 'grab':
				this.#setStatus('ready')
				this.emit('grab', msg)
				break
			case 'blocked':
				this.emit('blocked', msg)
				break
			case 'error':
				if (msg.code === 'permission') this.#setStatus('needs Accessibility permission')
				else this.log('warn', `Hover & turn: ${msg.message}`)
				break
			default:
				this.emit(msg.event, msg)
		}
	}
}
