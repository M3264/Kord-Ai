const path = require('path')
const fs = require('fs')

const config = () => require('../../config')
const { getData, storeData } = require('../db')
const { getMeta, lidToJid, zapo, mySudo, myMods } = require('../func')

const stored = path.join(__dirname, '..', 'store')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const resolveJid = async (sock, groupId, jid) => {
  if (!jid || typeof jid !== "string") return jid || ""
  if (jid.endsWith("@lid")) {
    return await lidToJid(sock, groupId, jid)
  }
  return jid
}

const formatMessage = (template, data) => {
  return template
    .replace(/@user/g, `@${data.user}`)
    .replace(/&user/g, `@${data.user}`)
    .replace(/@gname/g, data.gname)
    .replace(/&gname/g, data.gname)
    .replace(/@gdesc/g, data.gdesc)
    .replace(/&gdesc/g, data.gdesc)
    .replace(/@desc/g, data.gdesc)
    .replace(/&desc/g, data.gdesc)
    .replace(/@memcount/g, data.count)
    .replace(/&memcount/g, data.count)
    .replace(/@count/g, data.count)
    .replace(/&count/g, data.count)
    .replace(/@time/g, data.time)
    .replace(/&time/g, data.time)
}

const buildMessage = async (sock, template, num, metadata, title) => {
  const user = num.split('@')[0]
  const userpp = await sock.profilePictureUrl(num, "image").catch(() => "https://files.catbox.moe/wpi099.png")
  const currentTime = new Date().toLocaleString()
  
  const hasProfilePic = template.includes('@pp') || template.includes('&pp')
  const hasAd = template.includes('@ad') || template.includes('&ad')
  
  let message = formatMessage(template, {
    user,
    gname: metadata.subject,
    gdesc: metadata.desc || 'No description',
    count: metadata.participants.length,
    time: currentTime
  })
  
  message = message.replace(/@pp/g, '').replace(/&pp/g, '')
  message = message.replace(/@ad/g, '').replace(/&ad/g, '')
  
  let messageObj = {
    text: message,
    contextInfo: {
      mentionedJid: [num]
    }
  }
  
  if (hasProfilePic) {
    messageObj = {
      image: { url: userpp },
      caption: message,
      contextInfo: {
        mentionedJid: [num]
      }
    }
  }
  
  if (hasAd) {
    const imageName = title.includes('WELCOME') ? 'adduser.png' : 'removeuser.png'
    messageObj.contextInfo.externalAdReply = {
      showAdAttribution: false,
      title: title,
      body: `I am: ${config.BOT_NAME}`,
      thumbnail: fs.readFileSync(path.join(stored, imageName)),
      sourceUrl: "https://kord-ai.web.id",
      mediaType: 1,
      renderLargerThumbnail: false
    }
  }
  
  return messageObj
}

const handle = async (ev, sock) => {
  try {
    const z = await zapo()
    const { jidNormalizedUser } = z
    if (!ev || !ev.id || !ev.participants || ev.participants.length === 0) {
      return
    }

    let metadata = await getMeta(sock, ev.id).catch(e => null)
    if (!metadata || !metadata.participants) {
      return
    }
    let participants = ev.participants
    const botJid = jidNormalizedUser(sock.user.id)
    const ownerJid = `${config().OWNER_NUMBER}@s.whatsapp.net`
    
    const admins = jid => {
      return metadata.participants
        .filter(v => v.admin)
        .map(v => v.jid || v.phoneNumber)
        .includes(jid)
    }
    
    const isOwner = metadata.owner || ownerJid
    
    var gdata = await getData('group_events') || {}
    gdata[ev.id] = gdata[ev.id] || {
      events: false,
      add: true,
      remove: true,
      promote: true,
      demote: true,
      antipromote: false,
      antidemote: false,
      welcome: config.WELCOME_MSG || `╭━━━々 𝚆 𝙴 𝙻 𝙲 𝙾 𝙼 𝙴 々━━━╮
┃ ➺ *々 Welcome @user! to @gname*
┃ ➺ *々 Members: @count*
┃ ➺ We Hope You Have A Nice Time Here!
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
      goodbye: config.GOODBYE_MSG || `╭━━━々 𝙶 𝙾 𝙾 𝙳 𝙱 𝚈 𝙴 々━━━╮
┃ ➺ *々 @user! left @gname!*
┃ ➺ *々 Members: @count*
┃ ➺ We Hope He/She Had A Nice Time Here!
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━`
    }

    if (ev.action === 'add') {
      var lidJids = await getData('lidJids') || {}
      var hasNewMappings = false
      
      for (let participant of metadata.participants) {
        if (participant.id && participant.jid && !lidJids[participant.id]) {
          lidJids[participant.id] = participant.jid
          hasNewMappings = true
        }
      }
      
      if (hasNewMappings) {
        await storeData('lidJids', lidJids)
      }
      
      var akickList = await getData("akick") || []
      const lidMap = await getData('lidJids') || {}
      // normalize akick entries to phone digits (entries may be stored as @lid)
      const akickPhones = new Set(akickList.map(j => {
        let jid = String(j)
        if (jid.endsWith('@lid')) jid = lidMap[jid] || ''
        return jid.split('@')[0].replace(/\D/g, '')
      }).filter(Boolean))

      // antifake: kick new members whose country code is unallowed
      const afData = await getData("antifake") || {}
      const af = afData[ev.id]

      for (let p of participants) {
        const rawP = typeof p === "string" ? p : (p.phoneNumber || p.id || "")
        num = (await resolveJid(sock, ev.id, rawP)) || rawP || ""

        const numDigits = num.split("@")[0].replace(/\D/g, "")
        const rawDigits = rawP.split("@")[0].replace(/\D/g, "")
        // SUDO/MODS entries may hold phone digits OR lids — resolve lid entries via lidMap
        const privDigits = new Set()
        for (const e of [...mySudo(), ...myMods()]) {
          let j = String(e)
          if (j.endsWith("@lid")) j = lidMap[j] || ""
          const d = j.split("@")[0].replace(/\D/g, "")
          if (d) privDigits.add(d)
        }
        const mappedDigits = rawP.endsWith("@lid") ? String(lidMap[rawP] || "").split("@")[0].replace(/\D/g, "") : ""
        const isPrivileged = num === ownerJid ||
          [numDigits, mappedDigits, rawDigits].some(d => d && privDigits.has(d))

        if (af && af.on && Array.isArray(af.unallow) && af.unallow.length && typeof num === "string" && num.endsWith("@s.whatsapp.net")) {
          const digits = numDigits
          if (isPrivileged) {
            console.log('[akick] privileged member (sudo/mods/owner) — skip kicks:', digits)
          } else if (digits && af.unallow.some(code => digits.startsWith(code))) {
            await sock.sendMessage(ev.id, {
              text: `\`\`\`AntiFake: Kicking @${digits} (unallowed code)..\`\`\``,
              mentions: [num]
            })
            await sock.groupParticipantsUpdate(ev.id, [num], "remove")
            continue
          }
        }

        const akickRawDigits = new Set(akickList.map(j => String(j).split("@")[0].replace(/\D/g, "")).filter(Boolean))
        if (!isPrivileged && ((numDigits && akickPhones.has(numDigits)) || (rawDigits && akickRawDigits.has(rawDigits)))) {
          await sock.sendMessage(ev.id, {
            text: `\`\`\`Auto Kicking @${numDigits || rawDigits}..\`\`\``,
            mentions: [num || rawP]
          })
          await sock.groupParticipantsUpdate(ev.id, [num || rawP], "remove")
          continue
        } else if (isPrivileged && ((numDigits && akickPhones.has(numDigits)) || (rawDigits && akickRawDigits.has(rawDigits)))) {
          console.log('[akick] akick match but privileged — skipped:', numDigits || rawDigits)
        }
        
        if (gdata[ev.id].events !== false && gdata[ev.id].add !== false) {
          const messageObj = await buildMessage(sock, gdata[ev.id].welcome, num, metadata, "❲ WELCOME!! ❳")
          await sock.sendMessage(ev.id, messageObj)
        }
      }
    }
    else if (ev.action === 'remove' && gdata[ev.id].events !== false && gdata[ev.id].remove !== false) {
      for (let num of participants) {
        num = await resolveJid(sock, ev.id, num.phoneNumber || num.id)
        const messageObj = await buildMessage(sock, gdata[ev.id].goodbye, num, metadata, "❲ GOODBYE!! ❳")
        await sock.sendMessage(ev.id, messageObj)
      }
    }
    else if (ev.action === 'demote' && gdata[ev.id].events !== false && gdata[ev.id].demote !== false) {
      if (!ev.author) return
      
      for (let participant of participants) {
        participant = await resolveJid(sock, ev.id, participant.phoneNumber || participant.id)
        ev.author = await resolveJid(sock, ev.id, ev.author)
        var dtext = `❐ *@${participant.split('@')[0]}* _demoted from admin by_ *@${ev.author.split('@')[0]}*`
        await sock.sendMessage(ev.id, {
          text: dtext,
          contextInfo: {
            mentionedJid: [ev.author, participant]
          }
        })

        await sleep(500)
        
        const isParticipantProtected = participant === botJid || participant === ownerJid || participant === isOwner
        
        if (gdata[ev.id].antidemote !== false && 
            !isParticipantProtected &&
            ev.author !== isOwner && 
            ev.author !== botJid && 
            ev.author !== ownerJid &&
            admins(botJid) && 
            admins(ev.author)) {
          
          await sock.groupParticipantsUpdate(ev.id, [ev.author], "demote")
          var adtext = `❐ @${ev.author.split('@')[0]}, You shouldn't demote @${participant.split('@')[0]}`
          await sock.sendMessage(ev.id, {
            text: adtext,
            contextInfo: {
              mentionedJid: [ev.author, participant]
            }
          })
          await sock.groupParticipantsUpdate(ev.id, [participant], "promote")
        }
      }
    }
    else if (ev.action === 'promote' && gdata[ev.id].events !== false && gdata[ev.id].promote !== false) {
      if (!ev.author) return
      
      for (let participant of participants) {
        participant = await resolveJid(sock, ev.id, participant.phoneNumber || participant.id)
        ev.author = await resolveJid(sock, ev.id, ev.author)
        
        var ptext = `❐ *@${participant.split('@')[0]}* _promoted to admin by_ *@${ev.author.split('@')[0]}*`
        await sock.sendMessage(ev.id, {
          text: ptext,
          contextInfo: {
            mentionedJid: [ev.author, participant]
          }
        })

        await sleep(500)
        
        const isParticipantProtected = participant === botJid || participant === ownerJid || participant === isOwner
        
        if (gdata[ev.id].antipromote !== false && 
            !isParticipantProtected &&
            ev.author !== isOwner && 
            ev.author !== botJid && 
            ev.author !== ownerJid &&
            admins(botJid) && 
            admins(ev.author)) {
          
          await sock.groupParticipantsUpdate(ev.id, [ev.author], "demote")
          var aptext = `❐ @${ev.author.split('@')[0]}, You shouldn't promote @${participant.split('@')[0]}`
          await sock.sendMessage(ev.id, {
            text: aptext,
            contextInfo: {
              mentionedJid: [ev.author, participant]
            }
          })
          await sock.groupParticipantsUpdate(ev.id, [participant], "demote")
        }
      }
    }
    
    await storeData('group_events', gdata)
  } catch (err) {
    console.error("Error in group event handler:", err)
  }
}

module.exports = { handle }