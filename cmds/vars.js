/* 
 * Copyright © 2025 Mirage
 * This file is part of Kord and is licensed under the GNU GPLv3.
 * And I hope you know what you're doing here.
 * You may not use this file except in compliance with the License.
 * See the LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
 * -------------------------------------------------------------------------------
 */

const { kord, wtype, updateConfig, prefix, updateEnv, updateEnvSudo, addEnvSudo, removeEnvSudo, replaceEnvSudo, getEnvValue, envExists, listEnvKeys, toBoolean, getPlatformInfo, setVar, updateVar, delVar, getVars, config, myMods, getAdmins 
  } = require("../core")
  const fs = require("fs")
  
  
  
async function resolveUsers(m, text) {
  if (text.trim().toLowerCase() === 'admins') {
    if (!m.isGroup) return null
    const admins = await getAdmins(m.client, m.chat)
    return [...new Set(admins.filter(j => j.endsWith('@s.whatsapp.net')).map(j => j.split('@')[0]))]
  }
  const u = m.mentionedJid?.[0] || m.quoted?.senderPn || m.quoted?.sender || (text || '').trim()
  if (!u) return []
  if (u.endsWith('@lid') && m.isGroup) {
    try {
      const meta = await m.client.groupMetadata(m.chat)
      const hit = meta.participants.find(x => [x.id, x.jid, x.lid].filter(Boolean).some(v => v.split('@')[0] === u.split('@')[0]))
      const pn = hit?.phoneNumber || hit?.jid
      if (pn) return [pn.split('@')[0]]
    } catch (e) {}
  }
  return [u.split('@')[0].replace(/\D/g, '')]
}

kord({
  cmd: "setvar",
  desc: "set a config in config.env/config.js",
  fromMe: true,
  type: "config",
}, async (m, text)=> {
  try {
  if (!text)  return await m.send(`*provide the var name and value*\n_example: ${prefix}setvar SESSION_ID=kord-ai_321`)
  var [key, ...args] = text.split("=")
  key = key.toUpperCase()
  var value = args.join("=").trim()
  if (!key || !value) return await m.send(`*provide the var name and value*\n_example: ${prefix}setvar SESSION_ID kord-ai_321`) 
  const platformInfo = getPlatformInfo()
  if (platformInfo.platform === "render") {
    try {
      await m.send(`*_Config Successfully Set_* *${key.toUpperCase()}* _to_ *${value}*\n_Restarting..._`)
      await setVar(key.toUpperCase(), value)
    } catch (error) {
      await m.send(`*Error setting variable:* ${error.message}`)
    }
  } else {
    var isExist = await envExists()
    if (isExist) {
      if (!process.env[key]) {
        await updateEnv(key, value)
        return await m.send(`*Config set successfully!*\n\n_Created ${key} with value ${value}_`)
      } else {
        await updateEnv(key, value)
        return await m.send(`*Config set successfully!*`)
      }
    } else {
      await updateConfig(key, value)
      return await m.send(`*Config set successfully!*`)
    }
  }
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
cmd: "getvar",
  desc: "get all variables from config.js/config.env",
  fromMe: true,
  type: "config",
}, async (m, text) => {
  try {
    if (!text) return m.reply("_*provide var name...*_\n_example: getvar SUDO_")
    const key = text.trim().toUpperCase()
    if (typeof key !== 'string' || !key.trim()) {
    await m.reply("_*Invalid variable!...*_")
    } else if (await envExists()) {
    return await m.send(`*${key}*: ${process.env[key]}`)
    } else if (config()[key]) {
    return await m.send(`*${key}*: ${config()[key]}`)
    } else {
    await m.reply(`_*'${key}' not found in config*_`)
    }
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
  cmd: 'delvar',
  desc: "delete a variable/setting",
  fromMe: true,
  type: "config",
}, async (m, text) => {
  try {
  const key = text.trim().toUpperCase()
  const platformInfo = getPlatformInfo()
  if (platformInfo.platform === "render") {
    try {
      await m.send(`_*successfully deleted ${key}*_\n\n> restarting..`)
      await delVar(key)
    } catch (error) {
      await m.send(`*Error deleting variable:* ${error.message}`)
    }
  } else {
    var isExist = await envExists()
    if (isExist) {
      await updateEnv(key, null, { remove: true})
    } else {
      await updateConfig(key, null, {remove: true})
    }
    await m.send(`_*successfully deleted ${key}*_`)
  }
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
  cmd: "allvar",
  desc: "get all variables/settings",
  fromMe: true,
  type: "config",
}, async (m, text)=> {
  try {
  const platformInfo = getPlatformInfo()
  
  if (platformInfo.platform === "render") {
    try {
      const result = await getVars()
      if (result.success) {
  var data = '*All Vars (Render)*\n\n'
  for (var item of result.data) {
    const variable = item.envVar
    data += `*${variable.key}*: ${variable.value}\n`
  }
  return await m.send(data)
}
    } catch (error) {
      await m.send(`*Error getting variables:* ${error.message}`)
      return
    }
  }
  if (await envExists()) {
    var h = await listEnvKeys()
      var daa = '*All Vars*\n\n'
    for (var hh of h) {
      daa += `*${hh}*: ${process.env[hh]}\n`
    }
    return await m.send(`${daa}`)
  } else {
    const data = '*All Vars*\n\n' + Object.keys(config())
    .map(key => `*${key}:* ${config()[key]}`)
    .join('\n')
    return await m.send(`${data}`)
  }
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

async function updateAllConfig(key, value, m) {
  process.env[key] = value
  const platformInfo = getPlatformInfo()
  if (platformInfo.platform === "render") {
    try {
      await m.send(`*_${key} set to ${value}_*\n_Restarting..._`)
      if (process.env[key]) {
        await setVar(key, value)
      } else {
        await setVar(key, value)
      }
    } catch (error) {
      await m.send(`*Error updating variable:* ${error.message}`)
    }
  } else {
    var isExist = await envExists()
    if (isExist) {
      if (!process.env[key]) {
        await updateEnv(key, value)
        return await m.send(`*_${key} set to ${value}_*`)
      } else {
        await updateEnv(key, value)
        return await m.send(`*_${key} set to ${value}_*`)
      }
    } else {
      await updateConfig(key, value)
      return await m.send(`*_${key} set to ${value}_*`)
    }
  }
}

function toggle(cmdName, envKey, displayName) {
  try {
  return async (m, text, cmd) => {
    const allowed = [...myMods().map(x => x + '@s.whatsapp.net'), m.ownerJid]
    text = text.split(" ")[0].toLowerCase()
    const validInputs = ['on', 'off', 'true', 'false']

if (!text) {
  if (config().RES_TYPE.toLowerCase() === "button") {
    return await m.btnText("*Toggle on/off*", {
      [`${cmd} on`]: "ON",
      [`${cmd} off`]: "OFF",
    })
  } else if (config().RES_TYPE.toLowerCase() === "poll") {
    return await m.send({
      name: "*Toggle on/off*",
      values: [{ name: "on", id: `${cmdName} on` }, { name: "off", id: `${cmdName} off` }],
      withPrefix: true,
      onlyOnce: true,
      participates: allowed,
      selectableCount: true,
    }, {}, "poll")
  } else {
    return await m.send(`*Use:* ${cmd} on/off`)
  }
}

if (!validInputs.includes(text)) {
  return await m.send(`*Invalid option:* _${text}_\n_Use only 'on', 'off', 'true', or 'false'_`)
}
    
    var t = toBoolean(text)
    var envVal = process.env[envKey]
    var configVal = config()[envKey]
    if ((envVal !== undefined && toBoolean(envVal) == t) || (configVal !== undefined && toBoolean(configVal) == t)) {
  return await m.send(`*${displayName} already set to ${text}..*`)
    }
    
    await updateAllConfig(envKey, text, m)
  }
  } catch (e) {
    console.log("cmd error", e)
    return m.sendErr(e)
  }
}

function deltog() {
  try {
    return async (m, text, cmd) => {
      const allowed = [...myMods().map(x => x + '@s.whatsapp.net'), m.ownerJid]
      text = text.split(" ")[0].toLowerCase()
      const validInputs = ['on', 'p', 'chat', 'g', 'off']

      if (text && !validInputs.includes(text) && !text.match(/^\d+$/)) {
        return await m.send(`*Invalid option:* _${text}_\n_Use: 'on/p' (owner), 'chat/g' (in chat), 'off' (disable), or phone number_`)
      }

      if (!text) {
        if (config().RES_TYPE.toLowerCase() === "button") {
          return await m.btnText("*Antidelete Settings*", {
            [`${cmd} on`]: "TO OWNER",
            [`${cmd} chat`]: "IN CHAT",
            [`${cmd} off`]: "DISABLE",
          })
        } else if (config().RES_TYPE.toLowerCase() === "poll") {
          return await m.send({
            name: "*Antidelete Settings*",
            values: [
              { name: "To Owner", id: `${cmd} on` },
              { name: "In Chat", id: `${cmd} chat` },
              { name: "Disable", id: `${cmd} off` }
            ],
            withPrefix: true,
            onlyOnce: true,
            participates: allowed,
            selectableCount: true,
          }, {}, "poll")
        } else {
          return await m.send(`*Use:* ${cmd} on/p/chat/g/off or phone number\n\n*Options:*\n• on/p - Send to owner\n• chat/g - Send in chat\n• off - Disable\n• [number] - Send to specific number`)
        }
      }

      let finalValue = text
      if (text.match(/^\d+$/)) {
        finalValue = text
      }

      var envVal = process.env.ANTIDELETE
      var configVal = config().ANTIDELETE
      if ((envVal !== undefined && envVal === finalValue) || (configVal !== undefined && configVal === finalValue)) {
        return await m.send(`*Anti Delete already set to ${text}..*`)
      }

      await updateAllConfig('ANTIDELETE', finalValue, m)
    }
  } catch (e) {
    console.log("cmd error", e)
    return m.sendErr(e)
  }
}


function vvtog() {
  return async (m, text, cmd) => {
    const allowed = [...myMods().map(x => x + '@s.whatsapp.net'), m.ownerJid]
    const parts = text.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const opt = parts[0] || ''
    const flag = parts[1] || ''
    const { getData, storeData } = require("../core/db")

    if (!opt) {
      if (config().RES_TYPE.toLowerCase() === "button") {
        return await m.btnText("*AntiVV Settings*", {
          [`${cmd} owner`]: "TO OWNER",
          [`${cmd} chat`]: "THIS CHAT",
          [`${cmd} off`]: "DISABLE",
        })
      } else if (config().RES_TYPE.toLowerCase() === "poll") {
        return await m.send({
          name: "*AntiVV Settings*",
          values: [
            { name: "To Owner", id: `${cmd} owner` },
            { name: "This Chat", id: `${cmd} chat` },
            { name: "Disable", id: `${cmd} off` }
          ],
          withPrefix: true,
          onlyOnce: true,
          participates: allowed,
          selectableCount: true,
        }, {}, "poll")
      } else {
        return await m.send(`*Use:* ${cmd} owner/chat/off or phone number\n\n*Options:*\n• owner - Send to owner (all chats)\n• chat - Send in this chat only\n• chat -d - Stop sending in this chat\n• off - Disable everywhere\n• [number] - Send to specific number`)
      }
    }

    if (opt === 'chat' || opt === 'g') {
      let chats = await getData('antivv_chats')
      if (!Array.isArray(chats)) chats = []
      if (flag === '-d' || flag === 'off') {
        chats = chats.filter(c => c !== m.chat)
        await storeData('antivv_chats', chats)
        return await m.send(`*_ANTIVV chat disabled here_*`)
      }
      if (!chats.includes(m.chat)) chats.push(m.chat)
      await storeData('antivv_chats', chats)
      if (config().ANTIVV === 'chat' || config().ANTIVV === 'g') {
        process.env.ANTIVV = 'off'
        await updateAllConfig('ANTIVV', 'off', m)
      }
      return await m.send(`*_ANTIVV enabled in this chat_*${['owner','on','p'].includes(config().ANTIVV) ? '\n_Owner mode also on, vv goes to both_' : ''}`)
    }

    if (opt === 'off') {
      await storeData('antivv_chats', [])
      if (config().ANTIVV === 'off') return await m.send(`*_ANTIVV disabled everywhere_*`)
      return await updateAllConfig('ANTIVV', 'off', m)
    }

    if (['owner', 'on', 'p'].includes(opt) || /^\d+$/.test(opt)) {
      const val = opt === 'on' || opt === 'p' ? 'owner' : opt
      if (config().ANTIVV === val) return await m.send(`*AntiVV already set to ${val}..*`)
      return await updateAllConfig('ANTIVV', val, m)
    }

    return await m.send(`*Invalid option:* _${opt}_\n_Use: 'owner', 'chat', 'chat -d', 'off', or phone number_`)
  }
}

kord({
  cmd: "antivv|autovv",
  desc: "configure antivv settings",
  fromMe: true,
  type: "config",
}, vvtog())

kord({
  cmd: "readstatus",
  desc: "turn on/off readstatus",
  fromMe: true,
  type: "config",
}, toggle("readstatus", "STATUS_VIEW", "Read Status"))

kord({
  cmd: "likestatus",
  desc: "turn on/off likestatus",
  fromMe: true,
  type: "config",
}, toggle("likestatus", "LIKE_STATUS", "Like Status"))

kord({
  cmd: "startupmsg",
  desc: "turn on/off startupmsg",
  fromMe: true,
  type: "config",
}, toggle("startupmsg", "STARTUP_MSG", "Startup Msg"))


kord({
  cmd: "alwaysonline",
  desc: "turn on/off always online",
  fromMe: true,
  type: "config",
}, toggle("alwaysonline", "ALWAYS_ONLINE", "Always Online"))

kord({
  cmd: "antidelete",
  desc: "configure antidelete settings",
  fromMe: true,
  type: "config",
}, deltog())


kord({
  cmd: "deleted",
  desc: "deleted msg by index/chat, -deleted 2, -deleted 234... , -deleted jid@g.us",
  fromMe: wtype,
  type: "tools",
}, async (m, text) => {
  const args = (text || '').trim().split(/\s+/).filter(Boolean)
  let idx = 1, target = m.chat
  for (const a of args) {
    if (/^\d{1,2}$/.test(a)) idx = parseInt(a)
    else if (a.includes('@')) target = a.replace(/^@/, '')
    else if (/^\d{7,}$/.test(a.replace(/\D/g, ''))) target = `${a.replace(/\D/g, '')}@s.whatsapp.net`
  }
  if (m.mentionedJid?.[0]) target = m.mentionedJid[0]
  let list = global.lastDeleted?.[target]
  if (!Array.isArray(list) || !list.length) {
    const { getData } = require("../core/db")
    const saved = await getData(`lastDeleted:${target}`).catch(() => null)
    list = Array.isArray(saved) ? saved : (saved?.msg ? [saved] : [])
  }
  let last = list[idx - 1]
  if (last?.msg) {
      const revive = (o) => {
        if (!o || typeof o !== 'object') return o
        if (o.type === 'Buffer' && Array.isArray(o.data)) return Buffer.from(o.data)
        for (const k in o) o[k] = revive(o[k])
        return o
      }
      last.msg = revive(last.msg)
  }
  if (!last?.msg) return m.send(list.length
    ? `_*only ${list.length} deleted message(s) recorded for ${target}*_`
    : `_*no deleted message recorded for ${target}*_`)
  const sender = m.client.decodeJid(last.msg.key.participantAlt || last.msg.key.participant || last.msg.key.remoteJid)
  let fw
  if (last.media?.data) {
    const buf = Buffer.from(last.media.data, 'base64')
    const content = { [last.media.type]: buf }
    if (last.media.mimetype) content.mimetype = last.media.mimetype
    if (last.media.fileName) content.fileName = last.media.fileName
    if (last.media.caption) content.caption = last.media.caption
    if (last.media.ptt) content.ptt = true
    if (last.media.sound) content.sound = { buffer: Buffer.from(last.media.sound, 'base64'), seconds: last.media.seconds }
    fw = await m.client.sendMessage(m.chat, content, { quoted: m })
  } else {
    fw = await m.client.sendMessage(m.chat, { forward: last.msg }, { quoted: m })
  }
  const men = [sender, last.by].filter((j, i, a) => j && a.indexOf(j) === i)
  await m.client.sendMessage(m.chat, {
    text: `\`\`\`\n┌─────❖\n│ DELETED MESSAGE\n└┬────❖\n │▸ Sender    : @${sender.split('@')[0]}\n │▸ Deleted by: @${(last.by || sender).split('@')[0]}\n │▸ Time      : ${new Date(last.at).toLocaleTimeString()}\n └────────────────────┈\n\`\`\``,
    mentions: men,
  }, { quoted: fw })
})

kord({
  cmd: "antiedit",
  desc: "turn on/off Anti-Edit",
  fromMe: true,
  type: "config",
}, toggle("antiedit", "ANTI_EDIT", "Anti Edit"))

kord({
  cmd: "antieditchat",
  desc: "turn on/off antiedit in chat",
  fromMe: true,
  type: "config",
}, toggle("antieditchat", "ANTI_EDIT_IN_CHAT", "Anti Edit In Chat"))

kord({
  cmd: "savestatus",
  desc: "save status: on/off, or number/username to only save theirs",
  fromMe: true,
  type: "config",
}, async (m, text) => {
  const val = (text || '').trim()
  if (!val) return m.send(`*Save Status:* ${config().SAVE_STATUS}\n_Use: savestatus on/off, or savestatus 2348012345678, or savestatus username_`)
  const target = m.mentionedJid?.[0]?.split('@')[0] || val
  await updateAllConfig("SAVE_STATUS", target, m)
})

kord({
  cmd: "theme",
  desc: "set shared chat theme for everyone: theme <colorSchemeId> [stockImageId] [dim]",
  fromMe: true,
  type: "config",
}, async (m, text) => {
  const args = (text || '').trim().split(/\s+/).filter(Boolean)
  const pic = (m.image || m.video) ? m : (m.quoted?.image || m.quoted?.video) ? m.quoted : null
  const colors = { blue: 'Default-Blue@Minimal', royal: 'Royal-Blue@Tonal', 'royal-blue': 'Royal-Blue@Tonal', green: 'WhatsApp-Green@Tonal', emerald: 'Emerald@Tonal', pink: 'Pink@Tonal', red: 'Red@Tonal', purple: 'Tyrian-Purple@Tonal' }
  if (!args.length && !pic) return m.sendPillButtons('_Pick a chat theme color for everyone:_\n_Or reply an image with theme [color] for custom wallpaper_', [
    { id: `${prefix}theme blue`, text: '🔵 Blue' },
    { id: `${prefix}theme green`, text: '🟢 Green' },
    { id: `${prefix}theme red`, text: '🔴 Red' }
  ], { title: 'Chat Theme' })
  let scheme = args[0] || 'Royal-Blue@Tonal'
  if (colors[scheme.toLowerCase()]) scheme = colors[scheme.toLowerCase()]
  else if (!scheme.includes('@')) scheme += '@Tonal'
  if (args[1]?.toLowerCase() === 'minimal') { if (!scheme.endsWith('@Minimal')) scheme = scheme.replace('@Tonal', '') + '@Minimal'; args.splice(1, 1) }
  const setting = { settingTimestampMs: Date.now(), colorSchemeId: scheme }
  if (pic) {
    const buff = await m.client.downloadMediaMessage(pic)
    const up = await m.client.waUploadToServer(buff, { mediaType: 'chat-theme', mimetype: pic.video ? 'video/mp4' : 'image/jpeg' })
    setting.customImage = { directPath: up.directPath, mediaKey: up.mediaKey, fileEncSha256: up.fileEncSha256, fileSha256: up.fileSha256, dimLevel: parseFloat(args[1]) || 0.5 }
  } else if (args[1]) setting.stockImage = { stockImageId: args[1], dimLevel: parseFloat(args[2]) || 0.5 }
  await m.client.relayMessage(m.chat, {
    protocolMessage: { type: 34, chatThemeSetting: setting },
    messageContextInfo: { messageSecret: require('crypto').randomBytes(32) }
  })
  return m.send(`_*theme set: ${setting.colorSchemeId}${pic ? ' / custom pic' : args[1] ? ' / ' + args[1] : ''}*_`)
})

kord({
  cmd: "cmdreact",
  desc: "turn on/off command react",
  fromMe: true,
  type: "config",
}, toggle("cmdreact", "CMD_REACT", "Command React"))

kord({
  cmd: "readmsg|read",
  desc: "turn on/off read message",
  fromMe: true,
  type: "config",
}, toggle("readmsg", "READ_MESSAGE", "Read Message"))

kord({
  cmd: "rejectcall",
  desc: "turn on/off reject call",
  fromMe: true,
  type: "config",
}, toggle("rejectcall", "REJECT_CALL", "Reject Call"))

kord({
  cmd: "setsudo",
  desc: "add a user to sudo",
  fromMe: true,
  type: "config",
}, async (m, text) => {
  try {
  let users = []

  if (!text && !m.quoted) return await m.send("_Reply/mention/provide a user or type 'admins'_")

users = await resolveUsers(m, text)
if (users === null) return await m.send("_'admins' can only be used in groups_")
if (!users.length) return await m.send("_Reply/mention/provide a user_")

  const current = config().SUDO || ""
  const cNumbers = current.split(',').map(n => n.trim()).filter(n => n)
  const existing = new Set(cNumbers)
  const toAdd = users.filter(u => !existing.has(u))
  if (toAdd.length === 0) return await m.send("_User(s) already a sudo_")
  const nsn = [...existing, ...toAdd].join(",")

  if (m.client.platform === "render") {
    try {
      await m.send(`\`\`\`${toAdd.join(', ')} added to sudo list...\n_Restarting\`\`\``)
      await setVar("SUDO", nsn)
    } catch (er) {
      console.error(er)
      return await m.send(`error: ${er}`)
    }
  }

  const isExist = await envExists()
  if (isExist) {
    process.env.SUDO = nsn
    await updateEnv("SUDO", nsn)
    return await m.send(`\`\`\`${toAdd.join(', ')} added to sudo list...\`\`\``)
  } else {
    process.env.SUDO = nsn
    await updateConfig("SUDO", nsn, { replace: true })
    return await m.send(`\`\`\`${toAdd.join(', ')} added to sudo list...\`\`\``)
  }
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
  cmd: "delsudo",
  desc: "delete user from sudo list",
  fromMe: true,
  type: "config",
}, async (m, text) => {
  try {
  let users = []

  if (!text && !m.quoted) return await m.send("_Reply/mention/provide a user or type 'admins'_")

users = await resolveUsers(m, text)
if (users === null) return await m.send("_'admins' can only be used in groups_")
if (!users.length) return await m.send("_Reply/mention/provide a user_")

  const current = config().SUDO || ""
  const cNumbers = current.split(',').map(n => n.trim()).filter(n => n)
  const filtered = cNumbers.filter(n => !users.includes(n))
  if (filtered.length === cNumbers.length) return await m.send("_User(s) not in sudo list_")
  const nsn = filtered.length ? filtered.join(",") : "false"

  if (m.client.platform === "render") {
    try {
      await m.send(`\`\`\`${users.join(', ')} removed from sudo list...\n_Restarting\`\`\``)
      await setVar("SUDO", nsn)
    } catch (er) {
      console.error(er)
      return await m.send(`error: ${er}`)
    }
  }

  const isExist = await envExists()
  if (isExist) {
    process.env.SUDO = nsn
    await updateEnv("SUDO", nsn)
    return await m.send(`\`\`\`${users.join(', ')} removed from sudo list...\`\`\``)
  } else {
    process.env.SUDO = nsn
    await updateConfig("SUDO", nsn, { replace: true })
    return await m.send(`\`\`\`${users.join(', ')} removed from sudo list...\`\`\``)
  }
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})


kord({
cmd: "getsudo|allsudo",
  desc: "get all sudos",
  fromMe: wtype,
  type: "config",
}, async (m, text) => {
  try {
    var sudo = (config().SUDO || "")
    .split(",")
    .map(n => n.trim())
    .filter(n => n)
    if (sudo.length == 0) return await m.send("_Sudo list is empty_")
    var msg = "「 SUDO LIST 」\n"
    var mj = []
    for (var s of sudo) {
    var jid = s.trim() + '@s.whatsapp.net'
    msg += `❑ @${s}\n`
    mj.push(jid)
    }
    var fmsg = `\`\`\`${msg}\`\`\``
    return await m.send(fmsg, {mentions: mj
})
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
  cmd: "setmod|addmod",
  desc: "add a user to mod list",
  fromMe: true,
  type: "config",
}, async (m, text) => {
  try {
  let users = []

  if (!text && !m.quoted) return await m.send("_Reply/mention/provide a user or type 'admins'_")

users = await resolveUsers(m, text)
if (users === null) return await m.send("_'admins' can only be used in groups_")
if (!users.length) return await m.send("_Reply/mention/provide a user_")

  const current = config().MODS || ""
  const cNumbers = current.split(',').map(n => n.trim()).filter(n => n)
  const existing = new Set(cNumbers)
  const toAdd = users.filter(u => !existing.has(u))
  if (toAdd.length === 0) return await m.send("_User(s) already a mod_")
  const nsn = [...existing, ...toAdd].join(",")

  if (m.client.platform === "render") {
    try {
      await m.send(`\`\`\`${toAdd.join(', ')} added to mod list...\n_Restarting\`\`\``)
      await setVar("MODS", nsn)
    } catch (er) {
      console.error(er)
      return await m.send(`error: ${er}`)
    }
  }

  const isExist = await envExists()
  if (isExist) {
    process.env.MODS = nsn
    await updateEnv("MODS", nsn)
    return await m.send(`\`\`\`${toAdd.join(', ')} added to mod list...\`\`\``)
  } else {
    process.env.MODS = nsn
    await updateConfig("MODS", nsn, { replace: true })
    return await m.send(`\`\`\`${toAdd.join(', ')} added to mod list...\`\`\``)
  }
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
  cmd: "delmod",
  desc: "delete user from mod list",
  fromMe: true,
  type: "config",
}, async (m, text) => {
  try {
  let users = []

  if (!text && !m.quoted) return await m.send("_Reply/mention/provide a user or type 'admins'_")

users = await resolveUsers(m, text)
if (users === null) return await m.send("_'admins' can only be used in groups_")
if (!users.length) return await m.send("_Reply/mention/provide a user_")

  const current = config().MODS || ""
  const cNumbers = current.split(',').map(n => n.trim()).filter(n => n)
  const filtered = cNumbers.filter(n => !users.includes(n))
  if (filtered.length === cNumbers.length) return await m.send("_User(s) not in mod list_")
  const nsn = filtered.length ? filtered.join(",") : "false"

  if (m.client.platform === "render") {
    try {
      await m.send(`\`\`\`${users.join(', ')} removed from mod list...\n_Restarting\`\`\``)
      await setVar("MODS", nsn)
    } catch (er) {
      console.error(er)
      return await m.send(`error: ${er}`)
    }
  }

  const isExist = await envExists()
  if (isExist) {
    process.env.MODS = nsn
    await updateEnv("MODS", nsn)
    return await m.send(`\`\`\`${users.join(', ')} removed from mod list...\`\`\``)
  } else {
    process.env.MODS = nsn
    await updateConfig("MODS", nsn, { replace: true })
    return await m.send(`\`\`\`${users.join(', ')} removed from mod list...\`\`\``)
  }
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
cmd: "getmods|getmod|allmods",
  desc: "get all mods",
  fromMe: wtype,
  type: "config",
}, async (m, text) => {
  try {
    var modList = (config().MODS || "")
    .split(",")
    .map(n => n.trim())
    .filter(n => n)
    
    if (modList.length == 0)
    return await m.send("_Mod list is empty_")
    var msg = "「 MOD LIST 」\n"
    var mentionJids = []
    for (var u of modList) {
    msg += `❑ @${u}\n`
    mentionJids.push(u + '@s.whatsapp.net')
    }
    var fmsg = `\`\`\`${msg}\`\`\``
    return await m.send(fmsg, {
    mentions: mentionJids })
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})


kord({
cmd: "mode",
  desc: "set bot to private or public",
  fromMe: true,
  type: "config",
}, async (m, text) => {
  try {
    const allowed = [...myMods().map(x => x + '@s.whatsapp.net'), m.ownerJid]
    var cmdName = "mode"
    if (!text) return config().RES_TYPE.toLowerCase() == "poll" ? await m.send({
    name: "*Toggle private/public*",
    values: [{name: "private", id: `${cmdName} private`}, {name: "public", id: `${cmdName} public`}],
    withPrefix: true,
    onlyOnce: true,
    participates: allowed,
    selectableCount: true,
    }, {}, "poll") : await m.send("Use either public or private")
    if (text.toLowerCase() == "private") {
    if (config().WORKTYPE.toLowerCase() == "private") return await m.send("_Bot is already private.._")
    else {
    await updateAllConfig("WORKTYPE", "private", m)
    }
    } else if (text.toLowerCase() == "public") {
    if (config().WORKTYPE.toLowerCase() == "public") return await m.send("_Bot is already public.._")
    else {
    await updateAllConfig("WORKTYPE", "public", m)
    }
    } else {
    return config().RES_TYPE.toLowerCase() == "poll" ? await m.send({
    name: "*Toggle private/public*",
    values: [{name: "private", id: `${cmdName} private`}, {name: "public", id: `${cmdName} public`}],
    withPrefix: true,
    onlyOnce: true,
    participates: allowed,
    selectableCount: true,
    }, {}, "poll") : await m.send("Use either public or private")
    }
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
cmd: "statusemoji",
  desc: "set like status emoji",
  fromMe: true,
  type: "config",
}, async (m, text) => {
  try {
    if (!text) return await m.send("_provide an emoji:emojis_\n_example: statusemoji 🤍 or statusemoji 🤍,🥏")
    await updateAllConfig("STATUS_EMOJI", text, m)
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
  cmd: "savecmd",
  desc: "set save emoji",
  fromMe: true,
  type: "config",
}, async (m, text) => {
  try {
    if (!text) return await m.send("_provide an emoji_\n_example: savecmd 🤍")
    await updateAllConfig("SAVE_CMD", text, m)
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
  cmd: "vvcmd",
  desc: "set vv emoji",
  fromMe: true,
  type: "config",
}, async (m, text) => {
  try {
    if (!text) return await m.send("_provide an emoji_\n_example: vvcmd 🤍")
    await updateAllConfig("VV_CMD", text, m)
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})