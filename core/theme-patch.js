const fs = require('fs')
function patch(file, fn) {
  try {
    const s = fs.readFileSync(file, 'utf8')
    const out = fn(s)
    if (out !== s) fs.writeFileSync(file, out)
  } catch {}
}
patch('node_modules/zapo-js/dist/media/constants.js', s => s.includes('chat-theme') ? s :
  s.replace("    image: '/mms/image',", "    image: '/mms/image',\n    'chat-theme': '/mms/chat-wallpaper-image',"))
patch('node_modules/zapo-js/dist/protocol/media.js', s => s.includes('Chat Wallpaper') ? s :
  s.replace("    document: bytes_1.TEXT_ENCODER.encode('WhatsApp Document Keys'),",
    "    document: bytes_1.TEXT_ENCODER.encode('WhatsApp Document Keys'),\n    'chat-theme': bytes_1.TEXT_ENCODER.encode('WhatsApp Chat Wallpaper Keys'),"))
patch('node_modules/zapo-js/dist/message/encode/content.js', s => s.includes('chatThemeSetting') ? s :
  s.replace("function resolveEncMediaTypeFrom(msg) {\n    if (msg.imageMessage)",
    "function resolveEncMediaTypeFrom(msg) {\n    if (msg.protocolMessage?.chatThemeSetting)\n        return 'chat_theme';\n    if (msg.imageMessage)"))
patch('node_modules/zapo-js/dist/message/encode/content.js', s => s.includes("chatThemeSetting)\n        return constants_1.WA_STANZA_MSG_TYPES.MEDIA") ? s :
  s.replace("    if (msg.extendedTextMessage?.matchedText",
    "    if (msg.protocolMessage?.chatThemeSetting) {\n        return constants_1.WA_STANZA_MSG_TYPES.MEDIA;\n    }\n    if (msg.extendedTextMessage?.matchedText"))
