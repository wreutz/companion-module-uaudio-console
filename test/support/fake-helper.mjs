#!/usr/bin/env node
// Stand-in for the command-line helper (helper/uad-touch-helper): same stdin/stdout protocol.
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')
out({ event: 'ready', trusted: true })
let buf = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
	buf += d
	let i
	while ((i = buf.indexOf('\n')) >= 0) {
		const [cmd, steps] = buf.slice(0, i).split(' ')
		buf = buf.slice(i + 1)
		if (cmd === 'turn') {
			out({ event: 'grab', app: 'UAD Console' })
			out({ event: 'drag', steps: Number(steps) })
		} else if (cmd === 'quit') process.exit(0)
	}
})
process.stdin.on('end', () => process.exit(0))
