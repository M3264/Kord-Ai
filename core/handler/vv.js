const config = () => require('../../config')
const { getData } = require('../db')

function vvMedia(message) {
    let src = message
    let wrapped = false
    for (let i = 0; i < 4 && src; i++) {
        const inner = src.viewOnceMessage?.message || src.viewOnceMessageV2?.message ||
            src.viewOnceMessageV2Extension?.message
        if (!inner) break
        wrapped = true
        src = inner
    }
    for (const [key, kind] of [['imageMessage', 'image'], ['videoMessage', 'video'], ['audioMessage', 'audio']]) {
        const media = src?.[key]
        if (media && (wrapped || media.viewOnce)) return { kind, media }
    }
    return null
}

const antivv = async (s, m) => {
    try {
        if (!m?.message || m.key?.fromMe) return
        const chat = m.key.remoteJid
        if (!chat || chat === 'status@broadcast') return

        const vv = vvMedia(m.message)
        if (!vv) return

        const mode = String(config().ANTIVV || 'off').toLowerCase()
        const targets = []
        if (mode === 'owner' || mode === 'on' || mode === 'p') {
            targets.push(`${String(config().OWNER_NUMBER).replace(/\D/g, '')}@s.whatsapp.net`)
        } else if (/^\d+$/.test(mode)) {
            targets.push(`${mode}@s.whatsapp.net`)
        } else if (mode.includes('@')) {
            targets.push(mode)
        }
        const chats = await getData('antivv_chats').catch(() => null)
        if (mode === 'chat' || mode === 'g' || (Array.isArray(chats) && chats.includes(chat))) {
            if (!targets.includes(chat)) targets.push(chat)
        }
        if (!targets.length) return

        const sender = s.decodeJid(m.key.participantAlt || m.key.participant || chat)
        const buf = await s.downloadMediaMessage(m)
        if (!buf?.length) return

        let cn = 'Private Chat'
        if (chat.endsWith('@g.us')) {
            try { cn = (await s.groupMetadata(chat)).subject } catch { cn = chat.split('@')[0] }
        }
        const caption = vv.media.caption || ''

        const quoted = {
            key: { ...m.key, participant: m.key.participant || sender },
            message: m.message
        }
        const fakeQuoted = {
            key: { fromMe: false, participant: '0@s.whatsapp.net', remoteJid: 'status@broadcast', id: m.key.id },
            message: { conversation: '*ANTIVV DETECTED*' }
        }

        for (const target of targets) {
            const head = target === chat
                ? `_*𝌫 Viewonce from @${sender.split('@')[0]}*_`
                : `_*𝌫 Viewonce*\nSender: @${sender.split('@')[0]}\nChat: ${cn}_`
            const text = caption ? `${head}\n${caption}` : head
            const content = vv.kind === 'audio'
                ? { audio: buf, ptt: !!vv.media.ptt, mimetype: vv.media.mimetype || 'audio/ogg; codecs=opus' }
                : { [vv.kind]: buf, caption: text, mentions: [sender] }
            let sent
            try {
                sent = await s.sendMessage(target, content, { quoted })
            } catch (e1) {
                try {
                    sent = await s.sendMessage(target, content, { quoted: fakeQuoted })
                } catch (e2) {
                    console.error('antivv send failed', target, e2?.message || e2)
                    sent = await s.sendMessage(target, content)
                }
            }
            if (vv.kind === 'audio') {
                await s.sendMessage(target, { text, mentions: [sender] }, { quoted: sent })
            }
        }
    } catch (e) {
        console.error('antivv error:', e?.message || e)
    }
}

module.exports = { antivv, vvMedia }
