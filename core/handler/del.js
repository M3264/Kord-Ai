const chalk = require('chalk')
const config = () => require('../../config')
const { toBoolean, lidToJid   } = require('../func')
const { storeData, getData   } = require('../db')

const antidelete = async (s, u, opts = {}) => {
    const antiDeleteConfig = config().ANTIDELETE
    
    const c = u.key.remoteJid
    const id = u.message.protocolMessage.key.id
    const st = opts.store
    
    if (c === 'status@broadcast') return
    
    try {
        const m = await st.findMsg(id)
        if (!m || !m.message) return

        const rec = { msg: m, at: Date.now(), by: s.decodeJid(u.key.participantAlt || u.key.participant || u.participant || '') }
        global.lastDeleted = global.lastDeleted || {}
        if (!Array.isArray(global.lastDeleted[c])) {
            const prev = await getData(`lastDeleted:${c}`).catch(() => null)
            global.lastDeleted[c] = Array.isArray(prev) ? prev : (prev?.msg ? [prev] : [])
        }
        global.lastDeleted[c].unshift(rec)
        global.lastDeleted[c] = global.lastDeleted[c].slice(0, 10)
        const soundStk = m.message.audioStickerMessage?.message?.stickerMessage
        const mediaKey = soundStk ? 'stickerMessage'
            : ['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage', 'stickerMessage']
                .find(k => m.message[k])
        if (mediaKey) {
            try {
                const buf = await s.downloadMediaMessage(m)
                if (buf?.length && buf.length <= 16 * 1024 * 1024) {
                    const mm = soundStk || m.message[mediaKey]
                    rec.media = {
                        type: mediaKey.replace('Message', ''),
                        mimetype: mm.mimetype,
                        fileName: mm.fileName,
                        caption: mm.caption,
                        ptt: mm.ptt,
                        data: buf.toString('base64'),
                    }
                    if (soundStk?.audioMessage) {
                        const aud = await s.downloadMediaMessage({ message: { audioMessage: soundStk.audioMessage } })
                        if (aud?.length) {
                            rec.media.sound = aud.toString('base64')
                            rec.media.seconds = soundStk.audioMessage.seconds
                        }
                    }
                }
            } catch (e) { /* forward fallback still works while link lives */ }
        }
        storeData(`lastDeleted:${c}`, global.lastDeleted[c]).catch(() => {})
        if (!antiDeleteConfig || antiDeleteConfig === 'off') return

        const originalSender = s.decodeJid(m.key.participantAlt || m.key.participant || m.participant || u.key.participantAlt || u.key.participant || m.key.remoteJid)
        const deleter = s.decodeJid(u.key.participantAlt || u.key.participant || u.participant || originalSender)
        const sn = originalSender
        
        let targetJids = []
        if (antiDeleteConfig === 'p' || antiDeleteConfig === 'on') {
            targetJids = [`${config().OWNER_NUMBER}@s.whatsapp.net`]
        } else if (antiDeleteConfig === 'g' || antiDeleteConfig === 'chat') {
            targetJids = [c]
        } else if (antiDeleteConfig === 'off') {
            return
        } else if (antiDeleteConfig) {
            const jids = Array.isArray(antiDeleteConfig) ? antiDeleteConfig : [antiDeleteConfig]
            targetJids = jids.map(jid => {
                if (typeof jid === 'string' && jid.includes('@')) {
                    return jid
                } else {
                    return `${jid}@s.whatsapp.net`
                }
            })
        } else {
            return
        }

        const fq = {
            key: { fromMe: false, participant: "0@s.whatsapp.net", remoteJid: "status@broadcast", id: id },
            message: { conversation: "*ANTIDELETE DETECTED*" }
        }

        for (const targetJid of targetJids) {
            const fw = await s.sendMessage(targetJid, { forward: m }, { quoted: fq })

            if (fw) {
                let cn = "Private Chat"
                if (c.endsWith('@g.us')) {
                    try {
                        const gm = await s.groupMetadata(c)
                        cn = gm.subject
                    } catch (e) {
                        cn = c.split('@')[0]
                    }
                }

                const men = [sn, deleter].filter((j, i, a) => a.indexOf(j) === i)
                const isInChat = targetJid === c
                const txt = isInChat 
                    ? `\`\`\`
┌─────❖
│ DELETED MESSAGE
└┬────❖
 │▸ Sender    : @${sn.split('@')[0]}
 │▸ Deleted by: @${deleter.split('@')[0]}  
 │▸ Time      : ${new Date().toLocaleTimeString()}
 └─────────────────────┈
\`\`\``
                    : `\`\`\`
┌─────────❖
│ DELETION LOG  
└┬────────❖
 │▸ Timestamp : ${new Date().toLocaleString()}
 │▸ Sender    : @${sn?.split('@')[0]}
 │▸ Chat      : ${cn}
 │▸ Deleted by: @${deleter?.split('@')[0]}
 │▸ Group chat: ${c.endsWith('@g.us') ? 'Yes' : 'No'}
 └───────────────────────────┈
\`\`\``

                await s.sendMessage(targetJid, { text: txt, mentions: men }, { quoted: fw })
            }
        }
    } catch (e) {
        console.error(chalk.red(`Antidelete error: ${e?.message || e}`))
    }
}

module.exports = { antidelete   }