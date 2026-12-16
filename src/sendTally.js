import TSL5 from 'tsl-umd-v5'

const VALID_TALLY_STATES = new Set([0, 1, 2, 3])
const umd = new TSL5()

function sendTally(ip, port, index, rhTallyState, textTallyState, lhTallyState) {
	if (!ip) return false

	const normalizedPort = Number(port)
	const normalizedIndex = Number(index)
	const states = [rhTallyState, textTallyState, lhTallyState]

	if (!Number.isInteger(normalizedPort) || normalizedPort <= 0) return false
	if (!Number.isInteger(normalizedIndex) || normalizedIndex < 0) return false
	if (!states.every((state) => VALID_TALLY_STATES.has(state))) return false

	const tally = {
		screen: 0,
		index: normalizedIndex,
		display: {
			rh_tally: rhTallyState,
			text_tally: textTallyState,
			lh_tally: lhTallyState,
			brightness: 3,
			text: '',
		},
	}

	try {
		umd.sendTallyUDP(ip, normalizedPort, tally)
		return true
	} catch (error) {
		return false
	}
}

export { sendTally }