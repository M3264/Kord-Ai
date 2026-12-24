const config = () => require('../../config')
const { getData } = require('../db')
const { getWtype, decodeJid, getMeta, toBoolean } = require('../func')

const owner = config().OWNER_NUMBER
const ownerJid = `${owner}@s.whatsapp.net`

const mode = (config().WORKTYPE && config().WORKTYPE.toLowerCase().trim()) == 'public' ? 'public' : 'private'

const cmdMap = new Map()
let lastMapUpdate = 0

const buildCmdMap = (commands) => {
  const now = Date.now()
  if (cmdMap.size > 0 && now - lastMapUpdate < 30000) return

  cmdMap.clear()
  for (const cmd of commands) {
    if (!cmd.cmd) continue
    const aliases = cmd.cmd.split('|').map((c) => c.trim().toLowerCase())
    for (const alias of aliases) {
      cmdMap.set(alias, cmd)
    }
  }
  lastMapUpdate = now
}

const isAdmin = async (m, user, sock) => {
  try {
    const metadata = await getMeta(sock, m.chat)
    const groupAdmins = []
    for (const p of metadata.participants.filter(p => p.admin !== null)) {
      for (const v of [p.id, p.jid, p.lid, p.phoneNumber]) {
        if (v) groupAdmins.push(v.includes('@') ? v : `${v}@s.whatsapp.net`)
      }
    }
    return groupAdmins.includes(sock.decodeJid(user)) || groupAdmins.includes(m.senderPn)
  } catch {
    return false
  }
}

const handle = async (m, sock, store, noncmd, handler, commands) => {
  m.body = m.body.replace(/^([-/.])\s+(?=[a-z])/i, '$1')
  const cmdName = m.body.toLowerCase().split(' ')[0]

  buildCmdMap(commands)
  const mCmd = cmdMap.get(cmdName) || (noncmd ? null : commands.find((cmd) => {
    if (!cmd.cmd) return false
    return cmd.DismissPrefix && cmdName === cmd.cmd.split('|')[0].trim().toLowerCase()
  }))

  if (!mCmd || (noncmd && !mCmd.DismissPrefix)) return false

  if (mode === 'public' && !m.isCreator && !m.isSudo) {
    const ignored = await getData("ignored")
    if (Array.isArray(ignored) && ignored.includes(m.chat)) {
      return false
    }
  }

  if (getWtype() === 'yes' && !m.isCreator && !m.isSudo) {
    const pCmd = await getData("permit_cmd") || []
    let ok = false

    if (Array.isArray(pCmd)) {
      ok = pCmd.some((p) =>
        p.chatJid === m.chat &&
        ((p.cmdType && p.cmdType === mCmd?.type) ||
         (p.cmd && p.cmd === cmdName))
      )
    }

    if (!ok) return false
  }

  if (mCmd.adminOnly && m.isGroup && !(await isAdmin(m, m.sender, sock))) {
    return await m.send("_Admin only command_")
  }
  if (mCmd.pm && m.isGroup) return await m.send("_Pm only command_")
  if (mCmd.gc && !m.isGroup) return await m.send("_Group Only Command.._")
  if (!mCmd.cmd && !mCmd.on) return false
  if (mCmd.fromMe === true && !m.isCreator) return await m.send("_Owner only command_")

  const alias = cmdName
  m.command = handler + alias
  m.text = m.body.slice(alias.length).trim()

  if (toBoolean(config().READ_MESSAGE)) {
    sock.readMessages([m.key]).catch(() => {})
  }

  const reactConfig = toBoolean(config().CMD_REACT)
  const hourglass = mCmd.type === 'converter' || /shazam|findaudio|identifyaudio/.test(mCmd.cmd || '')
  if (hourglass) {
    m.send({ text: "⏳", key: m.key }, {}, 'react').catch(() => {})
  } else if (reactConfig) {
    m.send({ text: mCmd.react || "🪄", key: m.key }, {}, 'react').catch(() => {})
  }

  try {
    const result = await mCmd.function(m, m.text, m.command, store, sock)
    
    if (reactConfig || hourglass) {
      m.send({ text: "", key: m.key }, {}, 'react').catch(() => {})
    }
    
    if (m.command) {
      const cmdd = cmdName
      global.stats.cmdl.push({
        jid: m.key.remoteJid,
        sender: m.sender,
        command: cmdd,
        timestamp: Date.now()
      })
      if (global.stats.cmdl.length > 20)
        global.stats.cmdl.shift()
      global.stats.cmdc.set(
        cmdd,
        (global.stats.cmdc.get(cmdd) || 0) + 1
      )
    }

  } catch (e) {
    console.error("Error in command function:", e.message)
    if (reactConfig || hourglass) {
      m.send({ text: "", key: m.key }, {}, 'react').catch(() => {})
    }

    if (config().ERROR_MSG) {
      const errorText = `*${config().BOT_NAME.toUpperCase()} ERROR!*\n\nCommand: ${m.command} || ${cmdName}\n*User:* @${m.sender.split('@')[0]} (${m.pushName || 'No Name'})\nChat: ${m.chat} (${m.isGroup ? 'Group' : 'PM'})\nTime: ${new Date().toLocaleString()}\n\nError:\n\`\`\`${e.stack || e}\`\`\``

      sock.sendMessage(
        ownerJid,
        { text: errorText, mentions: [m.sender] },
        { quoted: m.data }
      ).catch(() => {})
    }
  }

  return true
}

module.exports = { handle }