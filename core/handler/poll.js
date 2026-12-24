const crypto = require('crypto')
const { smsg } = require('../message')
const { getData, storeData } = require('../db')

async function handleAddon(ev, sock, store, PREFIX_FOR_POLL) {
    try {
        if (ev.kind !== 'poll_vote') return null
        let names = ev.decrypted?.selectedOptionNames

        const pollMess = await getData("poll_message") || {}
        if (!pollMess.message?.length) return null

        let count = 0
        let contentsOfPoll
        for (let i = 0; i < pollMess.message.length; i++) {
            if (ev.targetMessageId == Object.keys(pollMess.message[i])[0]) {
                contentsOfPoll = pollMess.message[i]
                break
            }
            count++
        }
        if (!contentsOfPoll) return null

        const pollKey = Object.keys(contentsOfPoll)[0]
        const { onlyOnce, participates, withPrefix, values } = contentsOfPoll[pollKey]
        if (!participates?.[0]) return null

        if (!names?.length) {
            const hashes = (ev.decrypted?.pollVote?.selectedOptions || [])
                .map(h => Buffer.from(h).toString('hex'))
            names = values
                .filter(v => hashes.includes(crypto.createHash('sha256').update(v.name).digest('hex')))
                .map(v => v.name)
            if (process.env.CMD_LOG) console.log('[poll-debug] hashes:', hashes.length, 'matched:', names)
        }
        if (!names?.length) return null

        const picked = values.find(v => names.some(n => n.toLowerCase() === v.name.toLowerCase()))
        if (!picked) return null

        const body = withPrefix && !/^[-/!.#]/.test(picked.id)
            ? (PREFIX_FOR_POLL || '-') + picked.id
            : picked.id
        if (process.env.CMD_LOG) console.log('[poll-debug] dispatch body:', body)
        const raw = {
            key: { remoteJid: ev.key.remoteJid, remoteJidAlt: ev.key.remoteJidAlt, id: ev.key.id + 'POLL', fromMe: !!ev.key.fromMe, participant: ev.key.participant, participantAlt: ev.key.participantAlt },
            message: { conversation: body },
            messageTimestamp: ev.timestampSeconds,
        }
        const m = await smsg(sock, raw, store)
        m.isBot = false

        if (onlyOnce && participates.length == 1) {
            delete pollMess.message[count][pollKey]
        } else if (!pollMess.message[count][pollKey].votes.includes(m.sender)) {
            pollMess.message[count][pollKey].votes.push(m.sender)
        }
        await storeData('poll_message', pollMess)
        return m
    } catch (e) {
        console.error('poll addon error', e.message)
        return null
    }
}

async function handle(chatUpdate, sock, store) {
    return await smsg(sock, chatUpdate.messages?.[0], store)
}

module.exports = { handle, handleAddon }
