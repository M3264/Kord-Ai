const fs = require('fs')
const path = require('path')
const { writeExif, imageToWebp, videoToWebp, writeExifWebp, writeExifImg, writeExifVid, videoAudio } = require('./stk.js')
const { kord, commands } = require('./plugin')
const { isUrl, getBuffer } = require('./tools')
const axios = require('axios')
const FormData = require('form-data')
const { getData, storeData } = require('./db')
const fetch = require('node-fetch')
const config = () => require('../config')
const stkpack = config().STICKER_PACKNAME
const stkauthor = config().STICKER_AUTHOR
const ownerJid = `${config().OWNER_NUMBER}@s.whatsapp.net`
const { fromBuffer } = require('file-type')
const { mySudo, myMods, isAdmin, lidToJid } = require('./func')
const { getContentType, jidNormalizedUser } = require('./func')
const WA_DEFAULT_EPHEMERAL = 604800

const lidCache = new Map()
let lidSaveTimer = null
const lidPending = new Set()

async function getLid(sock, chat, lid) {
    const key = `${chat}:${lid}`
    if (lidCache.has(key)) return lidCache.get(key)
    const jid = await lidToJid(sock, chat, lid)
    lidCache.set(key, jid)
    return jid
}

async function sendInvaite(jid, conn, participant, inviteCode, inviteExpiration, proto, groupName = 'unknown subject', caption = 'Invitation to join my WhatsApp group', jpegThumbnail, options = {}) {
    const message = {
        groupInviteMessage: {
            inviteCode,
            inviteExpiration: parseInt(inviteExpiration) || + new Date(new Date + (3 * 86400000)),
            groupJid: jid,
            groupName,
            jpegThumbnail: null,
            caption
        }
    }
    const id = await conn.relayMessage(participant, message, options)
    return { key: { remoteJid: participant, fromMe: true, id }, message }
}

async function smsg(sock, m, str) {
    if (!m) return m
    
    if (m.key) {
        m.id = m.key.id
        m.isBot = m.id.startsWith('3EB0')
        m.isBaileys = m.id.startsWith('3EB0')
        m.chat = m.key.remoteJid
        m.fromMe = m.key.fromMe
        m.isGroup = m.chat.endsWith('@g.us')
        
        m.sender = sock.decodeJid(m.fromMe ? sock.user.id : (m.key?.participant || m.chat))
        m.lid = [m.key?.participant, m.key?.participantAlt].find(j => j?.endsWith('@lid')) || null
        m.senderPn = m.key?.participantAlt || m.key?.remoteJidAlt ||
            (m.sender.endsWith('@lid') && m.isGroup ? await getLid(sock, m.chat, m.sender).catch(() => null) : null) ||
            m.sender

        // capture lid -> phone mapping from every incoming group message (debounced persist)
        if (m.lid && m.senderPn?.endsWith('@s.whatsapp.net') && !lidCache.has(`${m.chat}:${m.lid}`)) {
            lidCache.set(`${m.chat}:${m.lid}`, m.senderPn)
            lidPending.add(m.lid)
            clearTimeout(lidSaveTimer)
            lidSaveTimer = setTimeout(async () => {
                try {
                    const cur = await getData('lidJids') || {}
                    let changed = false
                    for (const lid of lidPending) {
                        const phone = lidCache.get(`${m.chat}:${lid}`)
                        if (phone && !cur[lid]) { cur[lid] = phone; changed = true }
                    }
                    if (changed) await storeData('lidJids', cur)
                    lidPending.clear()
                } catch (e) { console.log('lidJids save failed:', e.message) }
            }, 30000)
        }
        
        if (m.isGroup) {
            m.client = sock
            m.isAdmin = await isAdmin(m)
        }
        
        const senderPhone = (m.senderPn || m.sender).split('@')[0]
        const senderLid = m.sender.split('@')[0].split(':')[0]
        const inList = list => list.includes(senderPhone) || list.includes(senderLid)
        m.isCreator = m.senderPn === ownerJid || m.sender === ownerJid || inList(await myMods())
        m.isSudo = m.senderPn === ownerJid || m.sender === ownerJid || inList(await mySudo())
        
        m.timestamp = typeof m.messageTimestamp === "object" ? m.messageTimestamp.low : m.messageTimestamp
        m.ownerJid = ownerJid
        m.user = {}
        m.user.jid = jidNormalizedUser(sock.user.id)
        m.user.number = m.user.jid.replace(/[^0-9]/g, "")
        m.user.lid = sock.user.lid ? sock.user.lid.replace(/:\d+@/, '@') : null
        if (m.isGroup) m.participant = sock.decodeJid(m.key.participant) || ''
    }
    
    if (m.message) {
        m.mtype = getContentType(m.message)
        const soundStk = m.mtype === 'audioStickerMessage' ? m.message.audioStickerMessage.message?.stickerMessage : null
        if (soundStk) m.mtype = 'stickerMessage'
        m.image = m.mtype === "imageMessage" ? true : false
        m.video = m.mtype === "videoMessage" ? true : false
        m.audio = m.mtype === "audioMessage" ? true : false
        m.sticker = m.mtype === "stickerMessage" ? true : false
        m.msg = soundStk || ((m.mtype == 'viewOnceMessage' || m.mtype == 'viewOnceMessageV2') ? 
            m.message[m.mtype].message[getContentType(m.message[m.mtype].message)] : 
            m.message[m.mtype])
        
        try {
            m.body = (m.mtype === 'conversation') ? m.message.conversation : 
                (m.mtype == 'imageMessage') && m.message.imageMessage.caption!=undefined ? m.message.imageMessage.caption : 
                (m.mtype == 'videoMessage') && m.message.videoMessage.caption!=undefined ? m.message.videoMessage.caption : 
                (m.mtype == 'extendedTextMessage') && m.message.extendedTextMessage.text!=undefined ? m.message.extendedTextMessage.text : 
                (m.mtype == 'buttonsResponseMessage') ? m.message.buttonsResponseMessage.selectedButtonId :
                (m.mtype == 'interactiveResponseMessage') ? (() => { try { return JSON.parse(m.message.interactiveResponseMessage.nativeFlowResponseMessage.paramsJson).id || '' } catch { return '' } })() :
                (m.mtype == 'listResponseMessage') ? m.message.listResponseMessage.singleSelectReply.selectedRowId : 
                (m.mtype == 'templateButtonReplyMessage') ? m.message.templateButtonReplyMessage.selectedId : 
                (m.mtype === 'messageContextInfo') ? (m.message.buttonsResponseMessage?.selectedButtonId || m.message.listResponseMessage?.singleSelectReply.selectedRowId || m.text) : ''
            
            m.data = { key: m.key, message: m.message }
        } catch {
            m.body = false    
        }
        
        m.mentionedJid = []
        if (m.msg?.contextInfo?.mentionedJid?.length) {
            for (let jid of m.msg.contextInfo.mentionedJid) {
                m.mentionedJid.push(sock.decodeJid(jid))
            }
        }
        
        let quoted = m.quoted = m.msg?.contextInfo?.quotedMessage || null
        
        if (quoted) {
            if (quoted.audioStickerMessage) quoted = quoted.audioStickerMessage.message
            let type = getContentType(quoted)

            if (!type) {
                m.quoted = {}
                m.quoted.text = typeof quoted === 'string' ? quoted : ''
                m.quoted.mtype = 'conversation'
            } else {
                if (type === 'conversation') {
                    m.quoted = {}
                    m.quoted.text = quoted[type]
                    m.quoted.mtype = type
                } else {
                    m.quoted = quoted[type]
                    m.quoted.mtype = type
                }
            }
            
            m.quoted.i = true
            m.quoted.id = m.msg.contextInfo.stanzaId
            
            let p = m.msg.contextInfo.participant
            m.quoted.sender = sock.decodeJid(p)
            m.quoted.lid = m.msg.contextInfo.participant
            m.quoted.fromMe = m.quoted.sender === sock.decodeJid(sock.user.id)
            m.quoted.media = /image|video|sticker|audio/.test(m.quoted.mtype)
            
            if (str && str.getname) {
                str.getname(m.quoted.chat).then((n) => {
                    m.quoted.pushName = n
                })
            }
            
            m.quoted.chat = m.msg.contextInfo.remoteJid || m.chat
            m.quoted.fromMe = m.quoted.sender === m.user.jid || (!!m.user.lid && m.quoted.sender === m.user.lid) || (!!m.user.lid && m.quoted.lid === m.user.lid)
            m.quoted.isBot = m.quoted.id ? m.quoted.id.startsWith('3EB0') : false
            m.quoted.isBaileys = m.quoted.id ? m.quoted.id.startsWith('3EB0') : false
            m.quoted.image = m.quoted.mtype === "imageMessage" ? true : false
            m.quoted.video = m.quoted.mtype === "videoMessage" ? true : false
            m.quoted.audio = m.quoted.mtype === "audioMessage" ? true : false
            m.quoted.sticker = m.quoted.mtype === "stickerMessage" ? true : false
            m.quoted.text = m.quoted.text || m.quoted.caption || m.quoted.conversation || m.quoted.contentText || m.quoted.selectedDisplayText || m.quoted.title || ''
            m.quoted.data = { key: m.quoted?.key, message: m.quoted?.message }
            
            m.quoted.mentionedJid = []
            if (m.quoted?.contextInfo?.mentionedJid?.length) {
                for (let jid of m.quoted?.contextInfo?.mentionedJid) {
                    m.quoted.mentionedJid.push(sock.decodeJid(jid))
                }
            }

            const qSenderPhone = m.quoted.sender.split('@')[0]
            m.quoted.isCreator = m.quoted.sender === ownerJid || (await myMods()).includes(qSenderPhone)
            m.quoted.isSudo = m.quoted.sender === ownerJid || (await mySudo()).includes(qSenderPhone)

      
      m.getQuotedObj = m.getQuotedMessage = async () => {
        if (!m.quoted.id) return false
        let q = await str.loadMessage(m.chat, m.quoted.id)
        return await smsg(sock, q, str)
      }
      
      const fakeObjData = {
        key: {
          remoteJid: m.quoted.chat,
          fromMe: m.quoted.fromMe,
          id: m.quoted.id
        },
        message: quoted,
        ...(m.isGroup ? { participant: m.quoted.sender } : {})
      }

      let vM = m.quoted.fakeObj = fakeObjData
      
      let { chat, fromMe, id } = m.quoted
      const key = {
        remoteJid: m.chat,
        fromMe: false,
        id: m.quoted.id,
        participant: m.quoted.sender
      }
      
      m.quoted.delete = async() => await sock.sendMessage(m.chat, { delete: key })
      m.quoted.download = () => sock.downloadMediaMessage(m.quoted)
    } else {
      m.quoted = {}
    }
  }
    
  if (m.msg?.url) m.download = () => sock.downloadMediaMessage(m.msg)
  
  m.text = (m.mtype === 'conversation')
    ? m.message.conversation
    : (m.mtype === 'extendedTextMessage' && m.message.extendedTextMessage.text !== undefined)
      ? m.message.extendedTextMessage.text
      : (m.body || '')
  
  m.isMediaURL = (url) => {
    const mediaExtensions = ['jpg', 'jpeg', 'png', 'gif', 'mp4', 'webm', 'webp']
    if (!url.includes('.')) return false
    const extension = url.split('.').pop().toLowerCase()
    return (mediaExtensions.includes(extension) && url.startsWith('http'))
  }
  
  m.copyNForward = (jid = m.chat, forceForward = false, options = {}) => sock.copyNForward(jid, m, forceForward, options)
  
  m.forwardMessage = async (jid, content, options = {}) => {
    try { 
      const forwardOptions = {
        forward: {
          key: content.key,
          message: content.message
        },
        ...options
      }
      return await sock.sendMessage(jid, forwardOptions)
    } catch (error) {
      console.error('Error in forwardMessage:', error)
      throw error
    }
  }

  m.sendsticker = (stik, id = m.chat, option = { mentions: [m.sender] }) => sock.sendMessage(id, { sticker: stik, contextInfo: { mentionedJid: option.mentions } }, { quoted: m })
  
  m.sendErr = (err, id = m.chat) => {
    const errorText = `*${config().BOT_NAME.toUpperCase()} ERROR!*

Command: ${m.body}
*User:* @${m.sender.split('@')[0]} (${m.pushName || 'No Name'})
Chat: ${m.chat} (${m.isGroup ? 'Group' : 'PM'})
Time: ${new Date().toLocaleString()}

Error:
\`\`\`${err.stack || err}\`\`\``

    return sock.sendMessage(m.ownerJid, { text: errorText, mentions: [m.sender] }, { quoted: m })
  }

  m.replyimg = (img, teks, id = m.chat, option = { mentions: [m.sender] }) => sock.sendMessage(id, { image: img, caption: teks, contextInfo: { mentionedJid: option.mentions } }, { quoted: m })
  
  m.imgurl = (img, teks, id = m.chat, option = { mentions: [m.sender] }) => sock.sendMessage(id, { image: {url: img }, caption: teks, contextInfo: { mentionedJid: option.mentions } }, { quoted: m })
  
  m.axios = (url, options = {}) => {
    return new Promise((resolve, reject) => {
      axios({
        method: 'GET',
        url: url,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/95.0.4638.69 Safari/537.36'
        },
        ...options
      })
      .then(response => resolve(response.data))
      .catch(error => reject(error))
    })
  }

  m.btnText = async (text, btnObj = {}, footer = "𝙺𝚘𝚛𝚍-𝚅𝟸") => {
    const entries = Object.entries(btnObj)
    const extra = entries.slice(3)
    const body = extra.length
      ? `${text}\n\n${extra.map(([id, display]) => `• ${display}: ${id}`).join('\n')}`
      : text
    return m.sendPillButtons(body, entries.slice(0, 3).map(([id, display]) => ({ id, text: display })), { title: text })
  }

  m.sendButtons = async (text, buttons = [], options = {}) => {
    const interactiveMessage = {
      body: { text },
      footer: { text: options.footer || '「 Kord - Ai 」' },
      header: { title: options.title || '', subtitle: '', hasMediaAttachment: !!options.image },
      nativeFlowMessage: {
        messageVersion: 1,
        buttons: buttons.filter(b => !b.url).map(b => ({
          name: 'quick_reply',
          buttonParamsJson: JSON.stringify({ display_text: b.text, id: b.id })
        }))
      }
    }
    if (options.image) {
      const buff = Buffer.isBuffer(options.image) ? options.image : await getBuffer(options.image)
      const up = await sock.waUploadToServer(buff, { mediaType: 'image', mimetype: 'image/jpeg' })
      interactiveMessage.header.imageMessage = {
        url: up.url, directPath: up.directPath, mediaKey: up.mediaKey,
        mimetype: 'image/jpeg', fileEncSha256: up.fileEncSha256,
        fileSha256: up.fileSha256, fileLength: up.fileLength || buff.length,
        mediaKeyTimestamp: Math.floor(Date.now() / 1000)
      }
    }
    const nodes = [{ tag: 'biz', attrs: {}, content: [{ tag: 'interactive', attrs: { type: 'native_flow', v: '1' }, content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }] }] }]
    const id = await sock.relayMessage(m.chat, { viewOnceMessage: { message: { interactiveMessage } } }, { additionalNodes: nodes })
    const key = { id, remoteJid: m.chat, fromMe: true }
    return { key, react: async (emoji) => sock.sendMessage(m.chat, { react: { text: emoji, key } }) }
  }

  m.sendPillButtons = async (text, buttons = [], options = {}) => {
    let thumb = null
    if (options.thumbnail) {
      try {
        const buff = Buffer.isBuffer(options.thumbnail) ? options.thumbnail : await getBuffer(options.thumbnail)
        try {
          const { Jimp } = require('jimp')
          const img = await Jimp.read(buff)
          img.cover({ w: 120, h: 120 })
          thumb = await img.getBuffer('image/jpeg', { quality: 85 })
        } catch { thumb = buff }
      } catch {}
    }
    const msg = {
      text,
      contentText: text,
      footerText: options.footer || '「 𝙆𝙤𝙧𝙙 - 𝘼𝙞 」',
      buttons: buttons.slice(0, 3).map(b => ({
        buttonId: b.id,
        buttonText: { displayText: b.text },
        type: 1
      })),
      headerType: 1
    }
    if (thumb) {
      msg.headerType = 6
      msg.locationMessage = {
        name: options.title || '',
        address: options.subtitle || 'YouTube Download',
        jpegThumbnail: thumb
      }
    }
    const id = await sock.relayMessage(m.chat, { buttonsMessage: msg })
    const key = { id, remoteJid: m.chat, fromMe: true }
    return { key, react: async (emoji) => sock.sendMessage(m.chat, { react: { text: emoji, key } }) }
  }

  m.sendGroupInviteMessage = async (jid) => {
    const code = await sock.groupInviteCode(m.chat)
    const link = `https://chat.whatsapp.com/${code}`
    await sock.sendMessage(jid, { text: `You have been invited to join the group:\n${link}` })
    return await m.send(`_*✓ Invite sent to @${jid.split('@')[0]}*_`, { mentions: [jid] })
  }

  m.getResponse = async function(sentMsg, timeout = 60000, wtype = false) {
    return new Promise((resolve, reject) => {
      const listenerId = 'resp_' + Math.random().toString(36).substring(2, 15)
      const timeoutId = setTimeout(() => {
        const index = commands.findIndex(cmd => cmd.listenerId === listenerId)
        if (index !== -1) {
          commands.splice(index, 1)
        }
        reject(new Error('Response timeout'))
      }, timeout)
      commands.push({
        on: 'text',
        listenerId: listenerId,
        fromMe: wtype,
        function: async (respMsg) => {
          if (respMsg.chat === m.chat &&
            respMsg.key.id !== sentMsg.key.id &&
            (!wtype || respMsg.fromMe === m.fromMe) &&
            (!respMsg.quoted || (respMsg.quoted && respMsg.quoted.id === sentMsg.key.id))) {
            clearTimeout(timeoutId)
            const index = commands.findIndex(cmd => cmd.listenerId === listenerId)
            if (index !== -1) {
              commands.splice(index, 1)
            }
            resolve(respMsg)
          }
        }
      })
    })
  }

  m.upload = (bufferOrPath, type = "normal") => {
    return new Promise(async (resolve, reject) => {
      try {
        const formData = new FormData()
        if (Buffer.isBuffer(bufferOrPath)) {
          const fileType = await fromBuffer(bufferOrPath)
          let fileName = fileType ? `file.${fileType.ext}` : "file"
          formData.append("file", bufferOrPath, fileName)
        } else if (typeof bufferOrPath === "string" && fs.existsSync(bufferOrPath)) {
          const fileName = bufferOrPath.split("/").pop()
          formData.append("file", fs.createReadStream(bufferOrPath), fileName)
        } else {
          return reject(new Error("Invalid file input. Provide a buffer or a valid file path."))
        }
        const uploadUrl = type === "normal" 
          ? "https://cdn.kordai.tech/upload" 
          : "https://cdn.kordai.tech/temp-upload"

        const response = await axios.post(uploadUrl, formData, {
          headers: {
            "X-API-Key": config().KORD_API_KEY || "",
            ...formData.getHeaders(),
          },
          timeout: 30000,
        })
        if (response.data?.data?.filename) {
          resolve(`https://cdn.kordai.tech/serve/${response.data.data.filename}`)
        } else {
          reject(new Error("Upload failed: No filename returned from server."))
        }
      } catch (error) {
        reject(new Error(`Upload error: ${error.response?.data || error.message}`))
      }
    })
  }
  
  m.sendstk = async (content, options = {packname: config().STICKER_PACKNAME, author: config().STICKER_AUTHOR } ) => {
    let filename, buffer
    try {
      buffer = Buffer.isBuffer(content) ? content : /^data:[^;]+;base64,/i.test(content) ? Buffer.from(content.split(',')[1], 'base64') : /^https?:\/\//.test(content) ? await getBuffer(content) : fs.existsSync(content) ? (filename = content, await fs.promises.readFile(content)) : null
      if (!buffer || buffer.length === 0) throw new Error('Invalid content: must be a Buffer, Base64 data URI, URL, or file path')
    } catch (error) { 
      throw new Error(`Failed to process content: ${error.message}`) 
    }
    let mime
    try { 
      ({ mime } = await fromBuffer(buffer)) 
    } catch (error) { 
      throw new Error(`Failed to detect mime type: ${error.message}`) 
    }
    try {
      const chat = m.chat, hasMetadata = options.packname || options.author, messageOptions = { ...options, ephemeralExpiration: WA_DEFAULT_EPHEMERAL }, quoted = { quoted: options.quoted }
      if (mime.includes('webp')) {
        let snd = options.sound && options.sound !== true ? (Buffer.isBuffer(options.sound) ? { buffer: options.sound } : options.sound) : null
        if (snd?.buffer) snd = await videoAudio(snd.buffer) || snd
        const soundSha256 = snd ? require('crypto').createHash('sha256').update(snd.buffer).digest('hex') : undefined
        const stickerUrl = await writeExifWebp(buffer, { packname: options.packname, author: options.author || (options.packname ? '' : ' '), soundSha256 })
        return await sock.sendMessage(chat, { sticker: { url: stickerUrl }, ...messageOptions, ...(snd ? { sound: snd } : {}) }, quoted)
      }
      const isImage = mime.includes('image'), convertFn = isImage ? imageToWebp : videoToWebp, exifFn = isImage ? writeExifImg : writeExifVid
      const sound = !isImage && options.sound !== false ? await videoAudio(buffer) : null
      const sticker = hasMetadata || sound
        ? { url: await exifFn(buffer, { packname: options.packname || config().STICKER_PACKNAME, author: options.author ?? config().STICKER_AUTHOR, soundSha256: sound?.sha256 }) }
        : await convertFn(buffer)
      return await sock.sendMessage(chat, { sticker, ...messageOptions, ...(sound ? { sound } : {}) }, quoted)
    } catch (error) {
      console.error('sendstk failed:', error.stack)
      throw new Error(`Failed to send sticker: ${error.message}`)
    }
  }

  m.reply = async (content, opt = { packname: config().STICKER_PACKNAME, author: config().STICKER_AUTHOR, thumbnail: "https://cdn.kordai.tech/serve/tuNyPANPYD2v.png" }, type = "text")  => {
    switch (type.toLowerCase()) {
      case "text": {
        let msgs = await sock.sendMessage(m.chat, { text: content, ...opt }, { quoted:m })
        msgs.edit = async (text) => {
          return await sock.sendMessage(m.chat, { text }, { edit: msgs.key })
        }
        msgs.react = async (x) => {
          return await sock.sendMessage(m.chat, {
            react: {
              text: x,
              key: msgs.key
            }
          })
        }
        msgs.delete = async () => {
          return await sock.sendMessage(m.chat, {
            delete: msgs.key
          })
        }
        return msgs
      }
      break

      case "image": {
        if (Buffer.isBuffer(content)) {
          return await sock.sendMessage(m.chat, { image: content, ...opt }, { quoted: m })
        } else if (isUrl(content)) {
          return await sock.sendMessage(m.chat, { image: { url: content }, ...opt }, { quoted: m })
        } else {
          throw new Error("Invalid image content")
        }
      }
      break

      case "video": {
        if (Buffer.isBuffer(content)) {
          return await sock.sendMessage(m.chat, { video: content, ...opt }, { ...opt, quoted: m })
        } else if (isUrl(content)) {
          return await sock.sendMessage(m.chat, { video: { url: content }, ...opt }, { ...opt, quoted: m })
        }
      }
      break

      case "audio": {
        if (Buffer.isBuffer(content)) {
          return await sock.sendMessage(m.chat, { audio: content, ...opt }, { ...opt })
        } else if (isUrl(content)) {
          return await sock.sendMessage(m.chat, { audio: { url: content }, ...opt }, { ...opt, quoted: m })
        }
      }
      break

      case "ad": {
        let thumbnailBuffer = null
        if (opt?.thumbnail) {
          if (typeof opt.thumbnail === "string" && opt.thumbnail.startsWith("http")) {
            thumbnailBuffer = await fetch(opt.thumbnail).then(res => res.buffer())
          } else if (Buffer.isBuffer(opt.thumbnail)) {
            thumbnailBuffer = opt.thumbnail
          }
        }

        const contextInfo = {
          externalAdReply: {
            title: opt.title || config().BOT_NAME,
            body: opt.body || "Kord-V2, Multi functional Wa Bot",
            mediaType: opt.mediaType || 1,
            thumbnailUrl: typeof opt.thumbnail === "string" ? opt.thumbnail : undefined,
            mediaUrl: opt.mediaUrl || 'https://kordai.tech',
            sourceUrl: opt.sourceUrl || 'https://kordai.tech',
            showAdAttribution: opt.showAdAttribution || false,
            renderLargerThumbnail: opt.renderLargerThumbnail || false
          }
        }

        let messageObj = { contextInfo }
        if (opt.adType === "image") {
          if (Buffer.isBuffer(content)) {
            messageObj.image = content
          } else if (isUrl(content)) {
            messageObj.image = { url: content }
          } else {
            throw new Error("Invalid image content for ad")
          }
        } else if (opt.adType === "video") {
          if (Buffer.isBuffer(content)) {
            messageObj.video = content
          } else if (isUrl(content)) {
            messageObj.video = { url: content }
          } else {
            throw new Error("Invalid video content for ad")
          }
        } else if (opt.adType === "audio") {
          if (Buffer.isBuffer(content)) {
            messageObj.audio = content
          } else if (isUrl(content)) {
            messageObj.audio = { url: content }
          } else {
            throw new Error("Invalid audio content for ad")
          }
        } else if (opt.adType === "document") {
          if (!opt.mimetype) throw new Error("Mimetype is required for document ad")
          if (Buffer.isBuffer(content)) {
            messageObj.document = content
          } else if (isUrl(content)) {
            messageObj.document = { url: content }
          } else {
            throw new Error("Invalid document content for ad")
          }
        } else {
          messageObj.text = content
        }

        return await sock.sendMessage(m.chat, { ...messageObj, ...opt }, { quoted: m })
      }
      break

      case "sticker":
        return await m.sendstk(content, {
          packname: opt.packname,
          author: opt.author,
          ...opt
        })
      break

      case "document":
        if (!opt.mimetype) throw new Error("Mimetype is required for document")
        if (Buffer.isBuffer(content)) {
          return sock.sendMessage(m.chat, { document: content, ...opt }, { quoted: m })
        } else if (isUrl(content)) {
          return sock.sendMessage(m.chat, {
            document: { url: content },
            ...opt
          }, { quoted: m })
        }
      break
    }
  }

  m.send = async (content, opt = { packname: config().STICKER_PACKNAME, author: config().STICKER_AUTHOR, thumbnail: "https://cdn.kordai.tech/serve/tuNyPANPYD2v.png" }, type = "text")  => {
    switch (type.toLowerCase()) {
      case "text": {
        let msgs = await sock.sendMessage(m.chat, { text: content, ...opt }, { quoted:m })
        msgs.edit = async (text) => {
          return await sock.sendMessage(m.chat, { text }, { edit: msgs.key })
        }
        msgs.react = async (x) => {
          return await sock.sendMessage(m.chat, {
            react: {
              text: x,
              key: msgs.key
            }
          })
        }
        msgs.delete = async () => {
          return await sock.sendMessage(m.chat, {
            delete: msgs.key
          })
        }
        return msgs
      }
      break

      case "image": {
        let msgs
        if (Buffer.isBuffer(content)) {
          msgs = await sock.sendMessage(m.chat, { image: content, ...opt }, { quoted: m })
        } else if (isUrl(content)) {
          msgs = await sock.sendMessage(m.chat, { image: { url: content }, ...opt }, { quoted: m })
        } else {
          throw new Error("Invalid image content")
        }

        msgs.edit = async (text) => {
          return await sock.sendMessage(m.chat, { text }, { edit: msgs.key })
        }

        msgs.react = async (x) => {
          return await sock.sendMessage(m.chat, {
            react: {
              text: x,
              key: msgs.key
            }
          })
        }

        msgs.delete = async () => {
          return await sock.sendMessage(m.chat, {
            delete: msgs.key
          })
        }

        return msgs
      }
      break

      case "video": {
        if (Buffer.isBuffer(content)) {
          return await sock.sendMessage(m.chat, { video: content, ...opt }, { ...opt, quoted: m })
        } else if (isUrl(content)) {
          return await sock.sendMessage(m.chat, { video: { url: content }, ...opt }, { ...opt, quoted: m })
        }
      }
      break

      case "audio": {
        if (Buffer.isBuffer(content)) {
          return await sock.sendMessage(m.chat, { audio: content, ...opt }, { ...opt })
        } else if (isUrl(content)) {
          return await sock.sendMessage(m.chat, { audio: { url: content }, ...opt }, { ...opt, quoted: m })
        }
      }
      break

      case "ad": {
        let thumbnailBuffer = null
        if (opt?.thumbnail) {
          if (typeof opt.thumbnail === "string" && opt.thumbnail.startsWith("http")) {
            thumbnailBuffer = await fetch(opt.thumbnail).then(res => res.buffer())
          } else if (Buffer.isBuffer(opt.thumbnail)) {
            thumbnailBuffer = opt.thumbnail
          }
        }

        const contextInfo = {
          externalAdReply: {
            title: opt.title || config().BOT_NAME,
            body: opt.body || "Kord-V2, Multi functional Wa Bot",
            mediaType: opt.mediaType || 1,
            thumbnailUrl: typeof opt.thumbnail === "string" ? opt.thumbnail : undefined,
            mediaUrl: opt.mediaUrl || 'https://kordai.tech',
            sourceUrl: opt.sourceUrl || 'https://kordai.tech',
            showAdAttribution: opt.showAdAttribution || false,
            renderLargerThumbnail: opt.renderLargerThumbnail || false
          }
        }

        let messageObj = { contextInfo }
        if (opt.adType === "image") {
          if (Buffer.isBuffer(content)) {
            messageObj.image = content
          } else if (isUrl(content)) {
            messageObj.image = { url: content }
          } else {
            throw new Error("Invalid image content for ad")
          }
        } else if (opt.adType === "video") {
          if (Buffer.isBuffer(content)) {
            messageObj.video = content
          } else if (isUrl(content)) {
            messageObj.video = { url: content }
          } else {
            throw new Error("Invalid video content for ad")
          }
        } else if (opt.adType === "audio") {
          if (Buffer.isBuffer(content)) {
            messageObj.audio = content
          } else if (isUrl(content)) {
            messageObj.audio = { url: content }
          } else {
            throw new Error("Invalid audio content for ad")
          }
        } else if (opt.adType === "document") {
          if (!opt.mimetype) throw new Error("Mimetype is required for document ad")
          if (Buffer.isBuffer(content)) {
            messageObj.document = content
          } else if (isUrl(content)) {
            messageObj.document = { url: content }
          } else {
            throw new Error("Invalid document content for ad")
          }
        } else {
          messageObj.text = content
        }

        return await sock.sendMessage(m.chat, { ...messageObj, ...opt }, { quoted: m })
      }
      break

      case "template":
        let optional = { key: { remoteJid: m.chat, fromMe: true, id: undefined }, message: content }
        let message = { viewOnceMessage: { message: { ...optional.message } } }
        await sock.relayMessage(m.chat, message, { messageId: optional.key.id })
      break

      case "sticker":
        return await m.sendstk(content, {
          packname: opt.packname,
          author: opt.author,
          ...opt
        })
      break

      case "document":
        if (!opt.mimetype) throw new Error("Mimetype is required for document")
        if (Buffer.isBuffer(content)) {
          return sock.sendMessage(m.chat, { document: content, ...opt })
        } else if (isUrl(content)) {
          return sock.sendMessage(m.chat, {
            document: { url: content },
            ...opt
          }, { quoted: m })
        }
      break

      case "react":
        return await sock.sendMessage(m.chat, {
          react: {
            text: content.text,
            key: content.key
          }
        })
      break

      case "delete": {
        const del = await sock.sendMessage(m.chat, {
          delete: {
            remoteJid: content.chat || m.chat,
            fromMe: content.fromMe,
            id: content.id,
            participant: content.sender
          }
        })
        if (content.mtype === "groupStatusMessageV2") {
          await sock.relayMessage(m.chat, {
            groupStatusMessageV2: {
              message: {
                protocolMessage: {
                  key: {
                    remoteJid: m.chat,
                    fromMe: false,
                    id: content.id,
                    participant: content.lid || content.sender
                  },
                  type: 0
                }
              }
            }
          }, { additionalNodes: [{ tag: "meta", attrs: { is_group_status: "true" } }] }).catch(() => {})
        }
        return del
      }
      break

      case 'poll':
        var pstore = await getData("poll_message") || {}
        if (!Array.isArray(pstore.message)) pstore.message = []
        const poll = await sock.sendMessage(m.chat, {
          poll: {
            name: content.name,
            values: content.values.map(v=>v.name),
            selectableCount: content.selectableCount
          },
          ephemeralExpiration: WA_DEFAULT_EPHEMERAL
        }, {
          quoted: opt.quoted
        })
        pstore.message.push({
          [poll.key.id]: {
            withPrefix: content.withPrefix || false,
            values: content.values,
            onlyOnce: content.onlyOnce || false,
            participates: content.participates || [],
            votes: []
          }
        })
        await storeData("poll_message", pstore)
        return poll
      break
    }
  }

  m.senddoc = (doc, type, id = m.chat, option = { 
    mentions: [m.sender], 
    filename: config().OWNER_NAME, 
    mimetype: type,
    externalAdRepl: {
      title: config().OWNER_NAME,
      body: ' ',
      thumbnailUrl: ``,
      thumbnail: "https://cdn.kordai.tech/serve/nqCgNgzzeflU.jpg",
      mediaType: 1,
      mediaUrl: '',
      sourceUrl: "https://cdn.kordai.tech/serve/nqCgNgzzeflU.jpg"
    } 
  }) => sock.sendMessage(id, { 
    document: doc, 
    mimetype: option.mimetype, 
    fileName: option.filename, 
    contextInfo: {
      externalAdReply: option.externalAdRepl,
      mentionedJid: option.mentions 
    } 
  }, { quoted: m })
  
  m.sendcontact = (name, info, number) => {
    var vcard = 'BEGIN:VCARD\n' + 'VERSION:3.0\n' + 'FN:' + name + '\n' + 'ORG:' + info + ';\n' + 'TEL;type=CELL;type=VOICE;waid=' + number + ':+' + number + '\n' + 'END:VCARD'
    sock.sendMessage(m.chat, { contacts: { displayName: name, contacts: [{ vcard }] } }, { quoted: m })
  }

  m.react = (emoji) => sock.sendMessage(m.chat, { react: { text: emoji, key: m.key } })
  m.client = sock

  return m
}

module.exports = { smsg }