// Stand-in for @companion-module/base in tests. The real InstanceBase only runs inside Companion
// (it talks to Companion over IPC); this one records what the module sets so tests can check it.

export const InstanceStatus = {
	Ok: 'ok',
	Connecting: 'connecting',
	Disconnected: 'disconnected',
	ConnectionFailure: 'connection_failure',
	BadConfig: 'bad_config',
	UnknownError: 'unknown_error',
	UnknownWarning: 'unknown_warning',
}

export class InstanceBase {
	constructor() {
		this.vars = {}
		this.varDefs = {}
		this.fbChecks = []
		this.status = []
		this.logs = []
	}
	get label() {
		return 'uad-console'
	}
	setActionDefinitions(a) {
		this.actionDefs = a
	}
	setFeedbackDefinitions(f) {
		this.feedbackDefs = f
	}
	setVariableDefinitions(v) {
		this.varDefs = v
	}
	setPresetDefinitions(structure, presets) {
		this.presetStructure = structure
		this.presetDefs = presets
	}
	setVariableValues(v) {
		Object.assign(this.vars, v)
	}
	checkFeedbacks(...types) {
		this.fbChecks.push(...types)
	}
	updateStatus(status, message) {
		this.status.push([status, message])
	}
	log(level, message) {
		this.logs.push(`${level}: ${message}`)
	}
}
