const TALLY_IDENTIFIER = '24'
const TALLY_START = 'ff'
const TALLY_TYPE_TO_STATE = {
	d1: 1,
	d2: 2,
	d3: 3,
}

function hexToBinary(hex) {
	return parseInt(hex, 16).toString(2).padStart(8, '0')
}

function findActiveBlockIndexes(partHex) {
	const bitfieldBytes = partHex.slice(4, 8)
	const bitfield = bitfieldBytes.map(hexToBinary).join('')
	const activeBlockIndexes = []

	for (let i = 0; i < bitfield.length; i++) {
		if (bitfield[i] === '1') {
			activeBlockIndexes.push(31 - i)
		}
	}

	return activeBlockIndexes
}

function findActiveBitsInByte(hexByte) {
	if (!hexByte) return []

	const binary = hexToBinary(hexByte)
	const activeBits = []

	for (let bit = 0; bit < 8; bit++) {
		if (binary[7 - bit] === '1') {
			activeBits.push(bit + 1)
		}
	}

	return activeBits
}

function processTallyPart(partHex) {
	const tallyIdentifier = partHex[1]
	const tallyType = partHex[2]
	const tallyStart = partHex[3]

	if (tallyIdentifier !== TALLY_IDENTIFIER || tallyStart !== TALLY_START) {
		return []
	}

	// Keep existing behavior: d4 is ignored, unknown types fall back to state 0.
	if (tallyType === 'd4') {
		return []
	}
	const tallyState = TALLY_TYPE_TO_STATE[tallyType] ?? 0

	const activeBlocks = findActiveBlockIndexes(partHex)
	if (activeBlocks.length === 0) return []

	const results = []
	for (let blockOffset = 0; blockOffset < activeBlocks.length; blockOffset++) {
		const blockIndex = activeBlocks[blockOffset]
		const blockByteIndex = 8 + blockOffset
		const activeBits = findActiveBitsInByte(partHex[blockByteIndex])
		const baseValue = blockIndex * 8

		for (const bitValue of activeBits) {
			results.push({
				tally: baseValue + bitValue,
				state: tallyState,
			})
		}
	}

	return results
}

function processTallyData(hexString) {
	const hexArray = hexString.split(' ')
	let currentIndex = 0
	const finalResults = []

	while (currentIndex < hexArray.length) {
		const partLength = parseInt(hexArray[currentIndex], 16)
		if (!partLength || hexArray[currentIndex + 1] !== TALLY_IDENTIFIER) {
			break
		}

		const partEnd = currentIndex + partLength + 1
		const tallyPart = hexArray.slice(currentIndex, partEnd)
		finalResults.push(...processTallyPart(tallyPart))

		currentIndex = partEnd
	}

	return finalResults
}

function updateTallyStates(hexString) {
	return processTallyData(hexString)
}

export { processTallyData, updateTallyStates }