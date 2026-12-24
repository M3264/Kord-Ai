/* 
 * Copyright © 2025 Mirage
 * This file is part of Kord and is licensed under the GNU GPLv3.
 * And I hope you know what you're doing here.
 * You may not use this file except in compliance with the License.
 * See the LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
 * -------------------------------------------------------------------------------
 */

const { kord,
 wtype,
 chatWithAi,
 gemini,
 chatgpt,
 getData,
 storeData,
 chatbotResponse,
 clearChatHistory,
 getAIStatus,
 prefix,
 commands
} = require("../core")
const axios = require('axios')

const keyNotice = async () => {
  const st = await getAIStatus().catch(() => null)
  if (st?.provider) return ''
  return `\n\n*no AI key set yet, chatbot won't reply.*\nget apikey either Gemini( https://aistudio.google.com/apikey ) or OpenAI( https://platform.openai.com/api-keys )\nthen set it at config (${prefix}setvar CHATBOT_APIKEY=your_key)`
}
 

kord({
  cmd: "openai",
  desc: "chat with ai (openai gpt-5 nano)",
  fromMe: wtype,
  type: "ai",
}, async (m, text) => {
  try {
    var prompt = text || m.quoted?.text
    if (!prompt) return await m.send("Hi!, What's Your Prompt?")
    return await m.send(await chatWithAi(prompt, "openai"))
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
  cmd: "gpt",
  desc: "chat with ai (openai fast)",
  fromMe: wtype,
  type: "ai",
}, async (m, text) => {
  try {
    var prompt = text || m.quoted?.text
    if (!prompt) return await m.send("Hi!, What's Your Prompt?")
    return await m.send(await chatWithAi(prompt, "openai-fast"))
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
  cmd: "gemini",
  desc: "chat with ai (gemini 2.5)",
  fromMe: wtype,
  type: "ai",
}, async (m, text) => {
  try {
    var prompt = text || m.quoted?.text
    if (!prompt) return await m.send("Hi!, What's Your Prompt?")
    return await m.send(await chatWithAi(prompt, "gemini"))
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
  cmd: "aisearch",
  desc: "chat with ai (gemini with google search)",
  fromMe: wtype,
  type: "ai",
}, async (m, text) => {
  try {
    var prompt = text || m.quoted?.text
    if (!prompt) return await m.send("Hi!, What's Your Prompt?")
    return await m.send(await chatWithAi(prompt, "gemini-search"))
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
  cmd: "mistral",
  desc: "chat with ai (mistral small 3.2)",
  fromMe: wtype,
  type: "ai",
}, async (m, text) => {
  try {
    var prompt = text || m.quoted?.text
    if (!prompt) return await m.send("Hi!, What's Your Prompt?")
    return await m.send(await chatWithAi(prompt, "mistral"))
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
  cmd: "deepseek",
  desc: "chat with ai (deepseek v3.1 reasoning)",
  fromMe: wtype,
  type: "ai",
}, async (m, text) => {
  try {
    var prompt = text || m.quoted?.text
    if (!prompt) return await m.send("Hi!, What's Your Prompt?")
    return await m.send(await chatWithAi(prompt, "deepseek"))
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
  cmd: "reasoning",
  desc: "chat with ai (openai o4 mini reasoning)",
  fromMe: wtype,
  type: "ai",
}, async (m, text) => {
  try {
    var prompt = text || m.quoted?.text
    if (!prompt) return await m.send("Hi!, What's Your Prompt?")
    return await m.send(await chatWithAi(prompt, "openai-reasoning"))
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
  cmd: "coder",
  desc: "chat with ai (qwen coder)",
  fromMe: wtype,
  type: "ai",
}, async (m, text) => {
  try {
    var prompt = text || m.quoted?.text
    if (!prompt) return await m.send("Hi!, What's Your Prompt?")
    return await m.send(await chatWithAi(prompt, "qwen-coder"))
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
  cmd: "llama",
  desc: "chat with ai (llama 3.1)",
  fromMe: wtype,
  type: "ai",
}, async (m, text) => {
  try {
    var prompt = text || m.quoted?.text
    if (!prompt) return await m.send("Hi!, What's Your Prompt?")
    return await m.send(await chatWithAi(prompt, "roblox-rp"))
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
  cmd: "bidara",
  desc: "chat with ai (nasa biomimetic designer)",
  fromMe: wtype,
  type: "ai",
}, async (m, text) => {
  try {
    var prompt = text || m.quoted?.text
    if (!prompt) return await m.send("Hi!, What's Your Prompt?")
    return await m.send(await chatWithAi(prompt, "bidara"))
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

var chatc = {
    active: false,
    global: false,
    activeChats: [
        '1234@g.us'
    ],
} 

if (!getData("chatbot_cfg")) {
    storeData("chatbot_cfg", JSON.stringify(chatc, null, 2))
}

kord({
  cmd: "chatbot",
  desc: "activate chatbot in chat",
  fromMe: true,
  type: "ai",
}, async (m, text, cmd) => {
  try {
    if (!text) return m.btnText("Toggle chatbot", {
      [`${cmd} on`]: "✅ ON",
      [`${cmd} off`]: "❌ OFF",
      [`${cmd} status`]: "📊 Status",
      [`${cmd} on all`]: "On (All chats)",
      [`${cmd} off all`]: "Off (All chats)",
      [`${cmd} clear`]: "🗑️ Clear History"
    })

    const args = text.split(" ")
    if (args && args.length > 0) {
      const option = args[0].toLowerCase()
      const value = args.length > 1 ? args[1] : null

      if (option === 'on' && value === 'all') {
        chatc.global = true
        await storeData('chatbot_cfg', JSON.stringify(chatc, null, 2))
        return await m.send('_*Chatbot enabled for all chats!*_' + await keyNotice(), { linkPreview: false })
      } else if (option === 'off' && value === 'all') {
        chatc.global = false
        await storeData('chatbot_cfg', JSON.stringify(chatc, null, 2))
        return await m.send('_*Chatbot disabled for all chats!*_')
      } else if (option === "on") {
        chatc.active = true
        if (!chatc.activeChats.includes(m.chat)) {
          chatc.activeChats.push(m.chat)
        }
        await storeData('chatbot_cfg', JSON.stringify(chatc, null, 2))
        return await m.send('_Chatbot is now active in this chat_' + await keyNotice(), { linkPreview: false })
      } else if (option === 'off') {
        chatc.activeChats = chatc.activeChats.filter(jid => jid !== m.chat)
         clearChatHistory(m.chat)
        await storeData('chatbot_cfg', JSON.stringify(chatc, null, 2))
        return await m.send("_Chatbot deactivated in this chat_")
      } else if (option === 'status') {
        const status = await getAIStatus()
        if (status) {
          return await m.send(`*AI Status:*\n• Status: ${status.status}\n• Provider: ${status.provider || 'none'}\n• Model: ${status.model || 'none'}\n• Active Sessions: ${status.activeSessions}\n• Last Updated: ${new Date(status.timestamp).toLocaleString()}`)
        } else {
          return await m.send('_Unable to fetch AI status_')
        }
      } else if (option === 'clear') {
        const cleared = clearChatHistory(m.chat)
        if (cleared) {
          return await m.send('_Chat history cleared successfully_')
        } else {
          return await m.send('_Failed to clear chat history_')
        }
      } else {
        return m.btnText("Toggle chatbot", {
          [`${cmd} on`]: "✅ON",
          [`${cmd} off`]: "OFF",
          [`${cmd} on all`]: "On (All chats)",
          [`${cmd} off all`]: "Off (All chats)",
          [`${cmd} status`]: "📊 Status",
          [`${cmd} clear`]: "🗑️ Clear History"
        })
      }
    } else {
      return m.btnText("Toggle chatbot", {
        [`${cmd} on`]: "✅ON",
        [`${cmd} off`]: "OFF",
        [`${cmd} on all`]: "On (All chats)",
        [`${cmd} off all`]: "Off (All chats)",
        [`${cmd} status`]: "📊 Status",
        [`${cmd} clear`]: "🗑️ Clear History"
      })
    }
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
  on: "text",
  fromMe: false,
}, async (m, text, x, store) => {
  try {
    const config = await getData("chatbot_cfg") || { global: false, activeChats: [] }
    if (!config) return

    const shouldRespond = (config.global || config.activeChats.includes(m.chat)) &&
                          (m.quoted?.fromMe || m.mentionedJid?.includes(m.user.jid) || (m.user.lid && m.mentionedJid?.includes(m.user.lid)))
    if (!shouldRespond) return

    const typingInterval = setInterval(() => {
      try {
        m.client.sendPresenceUpdate("composing", m.chat)
      } catch {}
    }, 1000)

    const notice = await keyNotice()
    if (notice) {
      clearInterval(typingInterval)
      m.client.sendPresenceUpdate("paused", m.chat).catch(() => {})
      return await m.send(notice.trim(), { linkPreview: false })
    }

    try {
      const response = await chatbotResponse(text, m.chat, m, m.client, store)
      clearInterval(typingInterval)
      m.client.sendPresenceUpdate("paused", m.chat).catch(() => {})
      
      if (response?.trim()) {
        await m.send(response.trim())
      }
    } catch (error) {
      clearInterval(typingInterval)
      m.client.sendPresenceUpdate("paused", m.chat).catch(() => {})
      console.error("AI response error:", error)

      let errorMessage = "rate limit, try again."
      if (/no ai key/i.test(error.message)) errorMessage = "no AI key set." + await keyNotice()

      if (error.message.includes('timeout')) {
        errorMessage = "Response took too long, please try again"
      } else if (error.message.includes('rate limit')) {
        errorMessage = "Too many requests, please wait a moment"
      } else if (error.message.includes('server error')) {
        errorMessage = "AI service is temporarily unavailable"
      }

      return await m.send(errorMessage, { linkPreview: false })
    }
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})