const chalk = require('chalk')
const path = require('path')
const fs = require('fs')

const config = () => require('../../config')
const { commands } = require('../plugin')
const { getData, storeData } = require('../db')
const { smsg } = require('../message')
const { wtype, prefix, getWtype, getMeta, parseJid, zapo, toBoolean } = require('../func')
const pollHandler = require('./poll')
const cmdHandler = require('./cmd')
const kws = require("../kws")

const owner = config().OWNER_NUMBER
const ownerJid = `${owner}@s.whatsapp.net`
const mode = (config().WORKTYPE && config().WORKTYPE.toLowerCase().trim()) == 'public' ? 'public' : 'private'


global.stats = {
  msgc: 0,
  cmdc: new Map(),
  cmdl: []
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const processedMessages = new Map()
const processedGroupsCache = new Map()
let bannedCache = null
let bannedCacheTime = 0
let permitCmdCache = null
let permitCmdCacheTime = 0

const setupMessageCleanup = () => {
  setInterval(() => {
    const now = Date.now()
    for (const [id, timestamp] of processedMessages) {
      if (now - timestamp > 1800000) {
        processedMessages.delete(id)
      }
    }
  }, 5 * 60 * 1000)
}

setupMessageCleanup()

const isValidMessage = message => message && message.message && message.key?.id

const getCachedBanned = async () => {
  const now = Date.now()
  if (bannedCache && now - bannedCacheTime < 5000) {
    return bannedCache
  }
  bannedCache = await getData("banned") || []
  bannedCacheTime = now
  return bannedCache
}

const getCachedPermitCmd = async () => {
  const now = Date.now()
  if (permitCmdCache && now - permitCmdCacheTime < 60000) {
    return permitCmdCache
  }
  permitCmdCache = await getData("permit_cmd") || {}
  permitCmdCacheTime = now
  return permitCmdCache
}

const handle = async (chatUpdate, sock, store) => {
  try {
    if (chatUpdate.type !== 'notify') return
    
    const msg = chatUpdate.messages?.[0]
    if (!isValidMessage(msg)) return
    if (msg.messageStubType) return

    const messageId = msg.key.id
    if (processedMessages.has(messageId)) return

    processedMessages.set(messageId, Date.now())

    if (msg.key.remoteJid?.endsWith('@g.us')) {
      const gid = msg.key.remoteJid
      if (!processedGroupsCache.has(gid)) {
        try {
          const metadata = await getMeta(sock, gid)
          let lidJids = await getData('lidJids') || {}
          let hasNewMappings = false
          
          for (let participant of metadata.participants) {
            if (participant.id && participant.jid || participant.phoneNumber && !lidJids[participant.id]) {
              lidJids[participant.id] = participant.jid || participant.phoneNumber 
              hasNewMappings = true
            }
          }
          
          if (hasNewMappings) {
            await storeData('lidJids', lidJids)
          }
          
          processedGroupsCache.set(gid, true)
        } catch (e) {
          console.log('Error saving lidJids for group:', e.message)
        }
      }
    }

    let m
    if (msg.message?.pollUpdateMessage) {
      m = await pollHandler.handle(chatUpdate, sock, store, prefix)
      if (!m) return
    } else {
      m = await smsg(sock, msg, store)
    }
    
    kws.updateMessage(m)
    global.stats.msgc++
    
    const presenceMode = toBoolean(config().ALWAYS_ONLINE) ? "available" : config().BOT_PRESENCE
    if (presenceMode && m.chat !== "120363420506313518@g.us") {
      sock.sendPresenceUpdate(presenceMode, m.chat).catch(() => {})
    }

    if (msg.key.remoteJid === "status@broadcast") {
      if (process.env.CMD_LOG) console.log('[status]', msg.key.participant, 'view:', config().STATUS_VIEW, 'like:', config().LIKE_STATUS)
      if (toBoolean(config().STATUS_VIEW)) {
        if (toBoolean(config().STATUS_VIEW) === true) {
          sock.readMessages([m.key]).catch(() => {})
        } else if (config().STATUS_VIEW.match(/only-view/gi)) {
          const jid = parseJid(config().STATUS_VIEW)
          if (jid.includes(m.sender)) sock.readMessages([m.key]).catch(() => {})
        } else if (config().STATUS_VIEW.match(/not-view/gi)) {
          const jid = parseJid(config().STATUS_VIEW)
          if (!jid.includes(m.sender)) sock.readMessages([m.key]).catch(() => {})
        }
      }
      
      if (toBoolean(config().LIKE_STATUS)) {
        const emojiList = (config().STATUS_EMOJI || "🤍").split(',')
        const emoji = emojiList.length > 1 ? emojiList[Math.floor(Math.random() * emojiList.length)] : emojiList[0]

        if (msg.key.remoteJid && msg.key.participant) {
          if (process.env.CMD_LOG) console.log('[status-react]', msg.key.participant)
          sock.sendMessage(
            msg.key.remoteJid,
            { react: { key: msg.key, text: emoji } },
            { statusJidList: [msg.key.participant] }
          ).catch(e => console.error('status react failed:', e.message))
        }
      }
      
      const saveCfg = String(config().SAVE_STATUS || '')
      const saveWanted = toBoolean(saveCfg) || saveCfg.split(',').map(x => x.trim().toLowerCase()).filter(Boolean)
        .some(x => x === String(m.senderPn || '').split('@')[0] || x === String(m.sender || '').split('@')[0]
          || x === String(msg.pushName || '').toLowerCase())
      if (saveWanted && !m.message.protocolMessage) {
        const mtype = m.mtype
        const buffer = mtype !== "extendedTextMessage" ? await m.client.downloadMediaMessage(m).catch(() => null) : null
        const caption = m.body || m.caption || ""
        
        let messageObj = {}
        
        if (mtype === "imageMessage") {
          messageObj.image = buffer
          if (caption) messageObj.caption = caption
        } else if (mtype === "videoMessage") {
          messageObj.video = buffer
          if (caption) messageObj.caption = caption
        } else if (mtype === "audioMessage") {
          messageObj.audio = buffer
        } else {
          messageObj.text = caption
        }
        
        sock.sendMessage(m.ownerJid, messageObj, { quoted: m }).catch(() => {})
      }
      
      return
    }
    
    if (toBoolean(config().READ_MESSAGE)) sock.readMessages([m.key]).catch(() => {})

    let handler = (!config().PREFIX || config().PREFIX === 'false' || config().PREFIX === 'null') ? false : config().PREFIX.trim()
    let noncmd = handler === false ? false : true
    
    if (handler !== false && (handler.startsWith('[') && handler.endsWith(']'))) {
      let handl = handler.replace('[', '').replace(']', '')
      for (let h of handl) {
        if (m.body.startsWith(h)) {
          m.body = m.body.replace(h, '').trim()
          noncmd = false
          handler = h
          break
        } else if (h === " ") {
          m.body = m.body.trim()
          noncmd = false
          handler = h
          break
        }
      }
    } else if (handler !== false && m.body.toLowerCase().startsWith(handler.toLowerCase())) {
      m.body = m.body.slice(handler.length).trim()
      noncmd = false
    }
    
    let stkCmd = await getData("stk_cmd") || {}
    if (m.mtype === "stickerMessage" && m.msg?.fileSha256) {
      const hash = Buffer.from(m.msg.fileSha256).toString("hex")
      if (stkCmd[hash]) {
        m.body = stkCmd[hash]
        noncmd = false
      }
    }
    
    let ban = await getCachedBanned()
    const digits = j => String(j || '').split('@')[0].replace(/\D/g, '')
    const myDigits = [digits(m.sender), digits(m.senderPn)].filter(Boolean)
    const isBanned = Array.isArray(ban) && ban.some(b => b === m.sender || b === m.senderPn || myDigits.includes(digits(b)))

    if (toBoolean(config().DISABLE_PM) && !m.isGroup) return
    if (toBoolean(config().DISABLE_GRP) && m.isGroup) return

    if (!isBanned) await cmdHandler.handle(m, sock, store, noncmd, handler, commands)
    
    const eventHandlers = commands.filter(cmd => cmd.on)
    for (const hdlr of eventHandlers) {
      try {
        if (!m) continue
        
        const isOwnercmd = hdlr.fromMe === true
        if (isOwnercmd && !m.isCreator) continue
        
        if (hdlr.on === "all" && m) {
          hdlr.function(m, m.body, m.command, chatUpdate, global.store)
        } else if (hdlr.on === "text" && m.text) {
          hdlr.function(m, m.text, m.command, global.store)
        } else if (hdlr.on === "sticker" && m.type === "stickerMessage") {
          hdlr.function(m, m.text, m.command, global.store)
        } else if (hdlr.on === "image" && m.type === "imageMessage") {
          hdlr.function(m, m.message.imageMessage.caption, m.command, global.store)
        } else if (hdlr.on === "video" && m.type === "videoMessage") {
          hdlr.function(m, m.message.videoMessage.caption, m.command, global.store)
        } else if (hdlr.on === "audio" && m.type === "audioMessage") {
          hdlr.function(m, m.text, m.command, global.store)
        }
      } catch (er) {
        console.error("error in listeners: ", er.message)
      }
    }

    if (toBoolean(config().LOG_MESSAGES)) {
      console.log(chalk.cyan('〔 NEW MESSAGE 〕'))
      console.log(chalk.gray(new Date().toLocaleString()))
      console.log(chalk.blue('〔 Content 〕: ') + chalk.white(m.body))
      console.log(chalk.green('〔 From 〕: ') + chalk.white(`${m.pushName || 'Unknown'} (${m.sender.split('@')[0]})`))
      const grpInfo = m.isGroup ? `Group (${m.groupName || m.chat})` : 'Private Chat'
      console.log(chalk.yellow('〔 In 〕: ') + chalk.white(grpInfo))
      console.log(chalk.gray('✘✘✘✘✘✘✘✘✘✘✘✘✘✘✘✘✘✘✘✘✘✘✘✘✘✘✘✘✘✘✘✘✘✘'))
    }
    
  } catch (e) {
    console.error("Error in message handler:", e.stack)
  }
}

module.exports = { handle }