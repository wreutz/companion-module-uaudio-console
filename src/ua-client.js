// Minimal client for the UA Mixer Engine's local TCP API (the same API UAD Console uses).
//
// Wire format (reverse-engineered by the community, not documented by Universal Audio):
//   request:  "<verb> <path>[ <json-value>]\0"     verbs: get | set | subscribe | unsubscribe
//   reply:    UTF-8 JSON terminated by "\0", always carrying a "path" key
//   - get  <path>                  -> {"path": "<path>", "data": {...}}  or {"path": ..., "error": "..."}
//   - set  <prop>/value <json>     -> ack {"path": "<prop>/value", "data": <applied value>}
//   - subscribe <prop>             -> {"path": "<prop>/value", "data": <value>} now and on every change
// There is no request id, so replies are matched purely by path.

import net from 'node:net'
import { EventEmitter } from 'node:events'

const NUL = 0x00
const MAX_FRAME_BYTES = 16 * 1024 * 1024

export class UAClient extends EventEmitter {
	/**
	 * @param {{host: string, port: number, log?: (level: string, msg: string) => void}} opts
	 */
	constructor(opts) {
		super()
		this.host = opts.host || '127.0.0.1'
		this.port = Number(opts.port) || 4710
		this.log = opts.log || (() => {})

		this.socket = null
		this.connected = false
		this.closing = false
		this.reconnectTimer = null
		this.reconnectDelay = 1000
		this.keepAliveTimer = null

		/** @type {Buffer[]} */
		this.chunks = []
		this.bufferedBytes = 0

		/** @type {Map<string, Array<{resolve: Function, reject: Function, timer: NodeJS.Timeout}>>} */
		this.pendingGets = new Map()
		/** property paths we currently hold a subscription for (on this socket) */
		this.subscriptions = new Set()
	}

	start() {
		this.closing = false
		this.#open()
	}

	destroy() {
		this.closing = true
		clearTimeout(this.reconnectTimer)
		clearInterval(this.keepAliveTimer)
		this.#rejectAllPending(new Error('client destroyed'))
		if (this.socket) {
			this.socket.removeAllListeners()
			this.socket.destroy()
			this.socket = null
		}
		this.connected = false
		this.removeAllListeners()
	}

	#open() {
		if (this.closing) return
		const socket = net.createConnection({ host: this.host, port: this.port })
		this.socket = socket
		socket.setNoDelay(true)
		socket.setKeepAlive(true, 5000)

		socket.on('connect', () => {
			this.connected = true
			this.reconnectDelay = 1000
			this.chunks = []
			this.bufferedBytes = 0
			this.subscriptions.clear()
			this.log('info', `Connected to UA Mixer Engine at ${this.host}:${this.port}`)
			this.emit('connected')
		})
		socket.on('data', (chunk) => this.#onData(chunk))
		socket.on('error', (err) => {
			// 'close' follows; just remember why
			this.lastError = err
		})
		socket.on('close', () => {
			const wasConnected = this.connected
			this.connected = false
			this.socket = null
			clearInterval(this.keepAliveTimer)
			this.subscriptions.clear()
			this.#rejectAllPending(new Error('connection closed'))
			if (wasConnected) this.log('warn', 'Connection to UA Mixer Engine closed')
			this.emit('disconnected', this.lastError)
			this.lastError = null
			this.#scheduleReconnect()
		})
	}

	#scheduleReconnect() {
		if (this.closing) return
		clearTimeout(this.reconnectTimer)
		this.reconnectTimer = setTimeout(() => this.#open(), this.reconnectDelay)
		this.reconnectDelay = Math.min(this.reconnectDelay * 2, 10000)
	}

	/**
	 * Some engine versions expose a root "Sleep" property and Console pings it every few seconds.
	 * Only call this if the root node actually has that property.
	 */
	startKeepAlive() {
		clearInterval(this.keepAliveTimer)
		this.keepAliveTimer = setInterval(() => this.#send('set /Sleep/value false'), 3000)
	}

	#onData(chunk) {
		let start = 0
		let idx = chunk.indexOf(NUL, start)
		while (idx !== -1) {
			const piece = chunk.subarray(start, idx)
			let frame
			if (this.chunks.length > 0) {
				this.chunks.push(piece)
				frame = Buffer.concat(this.chunks)
				this.chunks = []
				this.bufferedBytes = 0
			} else {
				frame = piece
			}
			this.#onFrame(frame)
			start = idx + 1
			idx = chunk.indexOf(NUL, start)
		}
		if (start < chunk.length) {
			const rest = chunk.subarray(start)
			this.chunks.push(Buffer.from(rest)) // copy: the socket may reuse its buffer
			this.bufferedBytes += rest.length
			if (this.bufferedBytes > MAX_FRAME_BYTES) {
				this.log('error', 'Oversized frame from engine, resetting connection')
				this.socket?.destroy()
			}
		}
	}

	#onFrame(buf) {
		if (buf.length === 0) return
		let msg
		try {
			msg = JSON.parse(buf.toString('utf8'))
		} catch (e) {
			this.log('debug', `Unparseable frame: ${buf.toString('utf8').slice(0, 200)}`)
			return
		}
		if (!msg || typeof msg.path !== 'string') return

		const waiters = this.pendingGets.get(msg.path)
		if (waiters) {
			this.pendingGets.delete(msg.path)
			for (const w of waiters) {
				clearTimeout(w.timer)
				if (msg.error !== undefined) w.reject(new Error(`${msg.path}: ${msg.error}`))
				else w.resolve(msg.data)
			}
			return
		}

		if (msg.error !== undefined) {
			this.emit('engineError', msg.path, msg.error)
			return
		}
		// subscription pushes, set-acks and changes made by other clients (Console itself)
		this.emit('message', msg.path, msg.data)
	}

	#send(line) {
		if (!this.socket || !this.connected) return false
		this.socket.write(Buffer.concat([Buffer.from(line, 'utf8'), Buffer.from([NUL])]))
		return true
	}

	/**
	 * Read a node or property.
	 * @param {string} path
	 * @param {number} [timeoutMs]
	 * @returns {Promise<any>} the "data" of the reply
	 */
	get(path, timeoutMs = 4000) {
		if (!this.connected) return Promise.reject(new Error('not connected'))
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				const list = this.pendingGets.get(path)
				if (list) {
					const i = list.findIndex((w) => w.timer === timer)
					if (i >= 0) list.splice(i, 1)
					if (list.length === 0) this.pendingGets.delete(path)
				}
				reject(new Error(`timeout waiting for ${path}`))
			}, timeoutMs)
			const entry = { resolve, reject, timer }
			const list = this.pendingGets.get(path)
			if (list) {
				list.push(entry) // an identical get is already in flight; its reply answers both
			} else {
				this.pendingGets.set(path, [entry])
				this.#send(`get ${path}`)
			}
		})
	}

	/**
	 * Write a property. `propPath` is the property itself, e.g. /devices/0/inputs/3/effects/1/Power
	 * @param {string} propPath
	 * @param {string|number|boolean} value
	 */
	set(propPath, value) {
		return this.#send(`set ${propPath}/value ${JSON.stringify(value)}`)
	}

	/** @param {string} propPath */
	subscribe(propPath) {
		if (this.subscriptions.has(propPath)) return
		if (this.#send(`subscribe ${propPath}`)) this.subscriptions.add(propPath)
	}

	/** @param {string} propPath */
	unsubscribe(propPath) {
		if (!this.subscriptions.has(propPath)) return
		this.subscriptions.delete(propPath)
		this.#send(`unsubscribe ${propPath}`)
	}

	#rejectAllPending(err) {
		for (const list of this.pendingGets.values()) {
			for (const w of list) {
				clearTimeout(w.timer)
				w.reject(err)
			}
		}
		this.pendingGets.clear()
	}
}
