const editNotif = new Map()
const { toBoolean   } = require('../func')

function isStatusUpdate(message) {
        const statusIndicators = [
        "ᆫ *CONNECTED* ᄀ",
        " ᆫ *CONNECTED* ᄀ "
    ]
        const messageText =
                message.message?.conversation ||
                message.message?.extendedTextMessage?.text ||
                message.message?.protocolMessage?.editedMessage?.conversation ||
                message.message?.protocolMessage?.editedMessage?.extendedTextMessage?.text ||
                ''
        return statusIndicators.some(indicator => messageText.includes(indicator))
}

const handleEdit = async (m, sock, store, config, ownerJid) => {
  try {
  const em = m.message.protocolMessage.editedMessage
  const k = m.message.protocolMessage.key
  
  if (isStatusUpdate(m)) return 
  let og = null
  try {
    og = await store.findMsg(k.id)
  } catch {}

  if (!og) {
    const h = await store.chatHistory(k.remoteJid, 10)
    const f = h.find(x => JSON.parse(x.message).key.id === k.id)
    if (f) og = JSON.parse(f.message)
  }

  if (!og) return

  const { sender, senderName } = await gSender(m, og, store)

  const o = og.message?.conversation || og.message?.extendedTextMessage?.text || og.message?.caption || 'N/A'
  const e = em?.conversation || em?.extendedTextMessage?.text || em?.caption || 'N/A'

  const rm = String.fromCharCode(8206).repeat(4001)

  const txt = `╭─❏ *Anti-Edit*
│ *Editor:* @${senderName}
│ *Time:* ${new Date().toLocaleString('en-US', { timeZone: config().TIMEZONE })}
╰───────────────${rm}

─── *ORIGINAL* ───
${o}

─── *EDITED* ───
${e}`

  const j = `${sender.split('@')[0]}@s.whatsapp.net`
  const opt = { text: txt, mentions: [j] }
  const to = k.remoteJid

  if (toBoolean(config().ANTI_EDIT) && canSendE(to)) {
    if (toBoolean(config().ANTI_EDIT_IN_CHAT)) await sock.sendMessage(to, opt, { quoted: m })
    await sock.sendMessage(ownerJid, opt, { quoted: m })
  }
  } catch (er) {
  console.error("antiedit", er)
}
}

function canSendE(chatId) {
  const last = editNotif.get(chatId)
  const now = Date.now()
  if (!last || now - last > 5000) {
    editNotif.set(chatId, now)
    return true
  }
  return false
}

async function gSender(message, originalMessage, store) {
  const isGroupChat = message.key.remoteJid.includes('@g.us')
  const sender =
    originalMessage.key.participant ||
    message.key.participant ||
    (message.key.fromMe ? message.key.participant : message.key.remoteJid)

  const senderName = await store.getname(sender) || (sender ? sender.split('@')[0] : 'Unknown')
  return { sender, senderName, isGroupChat }
}

module.exports = handleEdit