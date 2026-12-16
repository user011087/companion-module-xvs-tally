import { InstanceBase, Regex, InstanceStatus } from '@companion-module/base'
import { UpgradeScripts } from './upgrades.js'
import { UpdateActions } from './actions.js'
import { UpdateFeedbacks } from './feedbacks.js'
import { UpdateVariableDefinitions } from './variables.js'
import { updateTallyStates } from './tallyProcessor.js'
import { sendTally } from './sendTally.js'
import net from 'node:net'

export { UpgradeScripts }

const EMPTY_TALLY_STATE = Object.freeze({ RH: 0, TEXT: 0, LH: 0 })

function createEmptyTallyState() {
	return { ...EMPTY_TALLY_STATE }
}

function tallyStatesEqual(a, b) {
	return a.RH === b.RH && a.TEXT === b.TEXT && a.LH === b.LH
}

export default class ModuleInstance extends InstanceBase {
	constructor(internal) {
		super(internal)
		this.socket = null
		this.isConnected = false
		this.reconnectTimer = null
		this.tallyStateTracker = {}
	}

	async init(config) {
		this.config = config

		this.updateStatus(InstanceStatus.Ok)

		this.updateActions() // export actions
		this.updateFeedbacks() // export feedbacks
		this.updateVariableDefinitions() // export variable definitions

		this.initXvsConnection() // initiate connection to XVS
	}
	// When module gets deleted
	async destroy() {
		this.log('debug', 'destroy')
		this.stopReconnect()
		this.disconnectXvs()
	}

	async configUpdated(config) {
		this.config = config
		this.initXvsConnection()
	}

	// Return config fields for web config
	getConfigFields() {
		return [
			{
				type: 'textinput',
				id: 'xvs_host',
				label: 'XVS Tally IP Address',
				width: 8,
				regex: Regex.IP,
			},
			{
				type: 'textinput',
				id: 'xvs_port',
				label: 'XVS Tally Port',
				width: 4,
				regex: Regex.PORT,
			},
			{
				type: 'textinput',
				id: 'TFC_appworker',
				label: 'TFC AppWorker IP Address',
				width: 8,
				regex: Regex.IP,
			},
			{
				type: 'textinput',
				id: 'TFC_port',
				label: 'TFC Northbound Port',
				width: 4,
				regex: Regex.PORT,
			},
		]
	}

	updateActions() {
		UpdateActions(this)
	}

	updateFeedbacks() {
		UpdateFeedbacks(this)
	}

	updateVariableDefinitions() {
		UpdateVariableDefinitions(this)
	}

	// ---- XVS TCP connection ----

	initXvsConnection() {
		const host = this.config?.xvs_host
		const port = Number(this.config?.xvs_port)

		// Tear down any existing connection
		this.stopReconnect()
		this.disconnectXvs()

		if (!host || !port) {
			this.updateStatus(InstanceStatus.BadConfig, 'Missing XVS host/port')
			return
		}

		this.updateStatus(InstanceStatus.Connecting, `Connecting to XVS ${host}:${port}`)
		this.connectXvs(host, port)
	}

	connectXvs(host, port) {
		this.socket = new net.Socket()
		this.socket.setNoDelay(true)
		// Optional keepalive:
		// this.socket.setKeepAlive(true, 10000)

		this.socket.on('connect', () => {
			this.isConnected = true
			this.updateStatus(InstanceStatus.Ok, `Connected to XVS ${host}:${port}`)
			this.log('info', `Connected to XVS ${host}:${port}`)
		})

		this.socket.on('data', (data) => {
			this.handleTallyData(data)
		})

		this.socket.on('error', (err) => {
			this.log('error', `XVS socket error: ${err?.message ?? err}`)
			this.isConnected = false
			this.updateStatus(InstanceStatus.ConnectionFailure, 'XVS socket error')
			this.scheduleReconnect()
		})

		this.socket.on('close', () => {
			// close can happen without error
			if (this.isConnected) {
				this.log('warn', 'XVS connection closed')
			}
			this.isConnected = false
			this.updateStatus(InstanceStatus.Disconnected, 'XVS disconnected')
			this.scheduleReconnect()
		})

		try {
			this.socket.connect(port, host)
		} catch (e) {
			this.log('error', `XVS connect exception: ${e?.message ?? e}`)
			this.scheduleReconnect()
		}
	}

	disconnectXvs() {
		if (this.socket) {
			try {
				this.socket.removeAllListeners()
				this.socket.destroy()
			} catch (e) {
				// ignore
			}
			this.socket = null
		}
		this.isConnected = false
	}

	scheduleReconnect() {
		// avoid reconnect loops if config is bad
		const host = this.config?.xvs_host
		const port = Number(this.config?.xvs_port)
		if (!host || !port) return

		if (this.reconnectTimer) return

		this.reconnectTimer = setTimeout(() => {
			this.reconnectTimer = null
			this.initXvsConnection()
		}, 3000)
	}

	stopReconnect() {
		if (this.reconnectTimer) {
			clearTimeout(this.reconnectTimer)
			this.reconnectTimer = null
		}
	}

	handleTallyData(data) {
		const rawDataHex = data.toString('hex')
		this.log('debug', `XVS raw packet: ${rawDataHex}`)

		const bytes = rawDataHex.match(/.{1,2}/g)
		if (!bytes || bytes.length === 0) return

		const tallyResults = updateTallyStates(bytes.join(' '))
		if (tallyResults.length === 0) {
			this.log('debug', 'No valid tally packages detected')
			return
		}

		const nextTallyStateMap = this.buildTallyStateMap(tallyResults)
		this.sendChangedTallies(this.tallyStateTracker, nextTallyStateMap)
		this.tallyStateTracker = nextTallyStateMap
	}

	buildTallyStateMap(tallyResults) {
		const tallyMap = {}

		for (const result of tallyResults) {
			const tallyKey = String(result.tally)
			if (!tallyMap[tallyKey]) {
				tallyMap[tallyKey] = createEmptyTallyState()
			}

			switch (result.state) {
				case 3:
					tallyMap[tallyKey].RH = 3
					break
				case 2:
					tallyMap[tallyKey].LH = 2
					break
				case 1:
					tallyMap[tallyKey].TEXT = 1
					break
				default:
					break
			}
		}

		return tallyMap
	}

	sendChangedTallies(previousMap, nextMap) {
		const appWorker = this.config?.TFC_appworker
		const port = this.config?.TFC_port
		if (!appWorker || !port) {
			this.log('warn', 'Skipping tally send: missing TFC appworker/port config')
			return
		}

		const allTallyIndexes = new Set([...Object.keys(previousMap), ...Object.keys(nextMap)])

		for (const tallyIndex of allTallyIndexes) {
			const previousState = previousMap[tallyIndex] || EMPTY_TALLY_STATE
			const nextState = nextMap[tallyIndex] || EMPTY_TALLY_STATE

			if (tallyStatesEqual(previousState, nextState)) continue

			const wasSent = sendTally(appWorker, port, Number(tallyIndex), nextState.RH, nextState.TEXT, nextState.LH)

			if (wasSent) {
				this.log(
					'debug',
					`Tally update sent to ${appWorker}:${port} (index: ${tallyIndex}, RH: ${nextState.RH}, TEXT: ${nextState.TEXT}, LH: ${nextState.LH})`,
				)
			} else {
				this.log('warn', `Failed to send tally update for index ${tallyIndex}`)
			}
		}
	}
}
