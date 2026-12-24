const axios = require('axios')
const sharp = require('sharp')
const { needsLocalSticker, quoteImage, quoteReplySticker } = require('./tools')

const COLORS = ['#FFFFFF', '#000000', '#1f272a']
const PNG = Buffer.from('89504e470d0a1a0a', 'hex')

async function quoteSticker({ text, name, avatar, backgroundColor, replyMessage }) {
  const base = (process.env.KORD_API_URL || process.env.KORD_API || 'https://api.kordai.tech/api').replace(/\/$/, '')
  try {
    const response = await axios.post(`${base}/quote/generate`, {
      type: 'quote', format: 'png',
      backgroundColor: backgroundColor || COLORS[Math.floor(Math.random() * COLORS.length)],
      width: 512, height: 512, scale: 3,
      messages: [{
        avatar: true,
        from: { name, first_name: name, language_code: 'en', ...(avatar ? { photo: { url: avatar } } : {}) },
        text, replyMessage: replyMessage || {},
      }],
    }, {
      timeout: 20000, maxContentLength: 5 * 1024 * 1024, maxBodyLength: 64 * 1024,
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'KordBot/1.0' },
    })
    const data = response.data
    const encoded = data?.result?.image
    if (!data?.success || typeof encoded !== 'string' || encoded.length > 4 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new Error('Invalid quote image.')
    const image = Buffer.from(encoded, 'base64')
    if (!image.subarray(0, PNG.length).equals(PNG)) throw new Error('Invalid quote image.')
    return await sharp(image, { limitInputPixels: 2048 * 2048 })
      .trim()
      .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .webp({ quality: 92, alphaQuality: 100, effort: 4 })
      .toBuffer()
  } catch (error) {
    const message = error.response?.data?.message
    throw new Error(typeof message === 'string' && message.length <= 250 ? message : 'Quote stickers are temporarily unavailable. Please try again shortly.')
  }
}

function unwrapContent(message) {
  let content = message?.message || message
  const wrappers = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension', 'documentWithCaptionMessage']
  for (let depth = 0; depth < 6; depth++) {
    const wrapped = wrappers.map(key => content?.[key]?.message).find(Boolean)
    if (!wrapped) break
    content = wrapped
  }
  return content || {}
}

function messageText(message) {
  const content = unwrapContent(message)
  if (typeof content.conversation === 'string') return content.conversation
  for (const part of Object.values(content)) {
    if (part && typeof part === 'object') {
      const text = part.text || part.caption || part.contentText || part.selectedDisplayText || part.title
      if (typeof text === 'string') return text
    }
  }
  return ''
}

function messageContext(message) {
  const content = unwrapContent(message)
  return Object.values(content).find(part => part?.contextInfo?.quotedMessage)?.contextInfo
}

async function originalReply(m, store) {
  let context = m.quoted.contextInfo
  if (!context?.quotedMessage && store?.loadMessage && m.quoted.id) {
    const chats = [...new Set([m.chat, m.key?.remoteJid].filter(Boolean))]
    for (const chat of chats) {
      const parent = await store.loadMessage(chat, m.quoted.id)
      context = messageContext(parent)
      if (context?.quotedMessage) break
    }
  }
  let text, sender, senderAlias, knownName
  if (context?.quotedMessage) {
    text = messageText(context.quotedMessage)
    sender = context.participant
    senderAlias = context.participantAlt
  } else if (typeof m.getQuotedObj === 'function') {
    const parent = await m.getQuotedObj().catch(() => undefined)
    if (parent?.quoted?.i) {
      text = parent.quoted.text
      sender = parent.quoted.sender
      senderAlias = parent.quoted.lid
      knownName = parent.quoted.pushName
    }
  }
  if (text === undefined) throw new Error('The original reply is unavailable. The bot needs the replied message in its stored history.')
  if (typeof text !== 'string' || !text.trim()) throw new Error('The original replied message has no text or caption to display.')
  if (text.length > 4096) throw new Error('The original replied text must be 4096 characters or fewer.')
  const name = sender && store?.getname ? await store.getname(sender, {
    aliases: [senderAlias], fallback: knownName || 'User',
  }).catch(() => knownName || 'User') : knownName || 'User'
  return { name: String(name || 'User').slice(0, 128), text }
}

async function sendQuote(m, store, option = '') {
  const flags = String(option).trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!m.quoted?.i || !m.quoted.sender || flags.some(flag => !['r', '--reply', 'image', 'img', '--image'].includes(flag))) {
    const command = m.command || 'q'
    return m.send(`*Quote options*\n\nReply to a message, then use:\n\n• ${command} — sticker\n• ${command} r — sticker with the original reply\n• ${command} image — image\n• ${command} r image — image with the original reply`)
  }
  const text = m.quoted.text
  if (typeof text !== 'string' || !text.trim()) return m.send('_Reply to a message containing text or a caption._')
  if (text.length > 4096) return m.send('_Quoted text must be 4096 characters or fewer._')
  try {
    const replyMessage = flags.some(flag => ['r', '--reply'].includes(flag)) ? await originalReply(m, store) : undefined
    const avatar = await m.client.profilePictureUrl(m.quoted.sender, 'image').catch(() => undefined)
    const storedName = await store?.getname?.(m.quoted.sender, {
      aliases: [m.quoted.lid], fallback: m.quoted.pushName || 'User',
    }).catch(() => undefined)
    const name = String(storedName || m.quoted.pushName || 'User').slice(0, 128)
    const asImage = flags.some(flag => ['image', 'img', '--image'].includes(flag))
    if (asImage) {
      const backgroundColor = COLORS[Math.floor(Math.random() * COLORS.length)]
      const image = await quoteImage({ text, name, avatar, replyMessage, backgroundColor })
      return await m.send(image, { mimetype: 'image/jpeg' }, 'image')
    }
    const image = replyMessage || needsLocalSticker(text)
      ? await quoteReplySticker({ text, name, avatar, replyMessage, backgroundColor: COLORS[Math.floor(Math.random() * COLORS.length)] })
      : await quoteSticker({ text, name, avatar })
    return await m.sendstk(image)
  } catch (error) {
    return m.send(`_${error.message || 'Could not create the quote sticker. Please try again.'}_`)
  }
}

module.exports = { quoteSticker, sendQuote, originalReply }
