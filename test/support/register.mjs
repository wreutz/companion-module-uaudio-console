// node --import ./test/support/register.mjs: makes `import ... from '@companion-module/base'`
// load the test stand-in (base-stub.js) instead of the real package.
import module from 'node:module'

const stub = new URL('./base-stub.js', import.meta.url).href

module.registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier === '@companion-module/base') return { url: stub, shortCircuit: true }
		return nextResolve(specifier, context)
	},
})
