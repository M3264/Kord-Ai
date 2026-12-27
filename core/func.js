
const axios = require('axios')
const fs = require('fs')
const crypto = require('crypto')
const path = require('path')
const config = () => require('../config')
const { spawn } = require('child_process')
const ff = require('fluent-ffmpeg')
const fonts = require('./store/fonts')
const ffpeg = require('fluent-ffmpeg')
const { Blob } = require('buffer')
const cheerio = require('cheerio')
const { getData, storeData } = require('./db')
const FormData = require("form-data")
const { fromBuffer } = require("file-type")
const sharp = require('sharp')
const os = require('os')
const util = require("util")
const { Upload } = require('tus-js-client');


let zapoCache = null

async function zapo() {
    if (zapoCache) return zapoCache
    const lib = require('zapo-js')
    zapoCache = {
        proto: wrapProto(lib.proto),
        delay: lib.delay,
        getContentType,
        unwrapMsg,
        jidNormalizedUser,
        jidDecode,
        areJidsSameUser,
        WA_DEFAULT_EPHEMERAL: 604800,
        getKeyAuthor: (key, meId) => key.participant || (key.fromMe ? meId : key.remoteJid),
        getDevice: (id) => {
            if (!id) return 'unknown'
            if (id.startsWith('3A')) return 'ios'
            if (id.startsWith('3EB')) return 'web'
            if (id.startsWith('BAE')) return 'android'
            return 'unknown'
        },
        generateWAMessageFromContent: (jid, content, opts = {}) => ({
            key: { remoteJid: jid, fromMe: true, id: opts.messageId || ('3EB0' + Math.random().toString(16).slice(2, 18).toUpperCase()) },
            message: content,
        }),
        generateWAMessage: async (jid, content) => ({
            key: { remoteJid: jid, fromMe: true, id: '3EB0' + Math.random().toString(16).slice(2, 18).toUpperCase() },
            message: content.text ? { conversation: content.text } : content,
        }),
        prepareWAMessageMedia: async (media, opts = {}) => {
            const kind = media.image ? 'image' : media.video ? 'video' : media.audio ? 'audio' : null
            if (!kind) throw new Error('prepareWAMessageMedia: no media')
            const bytes = media[kind]
            const up = await opts.upload(bytes, { mediaType: kind, mimetype: media.mimetype })
            const msg = {
                url: up.url,
                directPath: up.directPath,
                mediaKey: up.mediaKey,
                fileSha256: up.fileSha256,
                fileEncSha256: up.fileEncSha256,
                fileLength: up.fileLength,
                mediaKeyTimestamp: up.mediaKeyTimestamp,
                mimetype: media.mimetype || up.mimetype || (kind === 'image' ? 'image/jpeg' : kind === 'video' ? 'video/mp4' : 'audio/mpeg'),
                caption: media.caption || undefined,
            }
            if (kind === 'audio') { msg.ptt = !!media.ptt; msg.seconds = media.seconds; msg.waveform = media.waveform }
            return { [`${kind}Message`]: msg }
        },
        downloadContentFromMessage: stub('downloadContentFromMessage', 'use sock.downloadMediaMessage'),
        downloadMediaMessage: stub('downloadMediaMessage', 'use sock.downloadMediaMessage'),
        decryptPollVote: stub('decryptPollVote', 'zapo decrypts poll votes itself, see message_addon'),
        getAggregateVotesInPollMessage: stub('getAggregateVotesInPollMessage', 'see message_addon'),
        getBinaryNodeChild: stub('getBinaryNodeChild'),
        getBinaryNodeChildren: stub('getBinaryNodeChildren'),
    }
    return zapoCache
}

async function dlPngs() {
  const jsonPath = path.join(__dirname, './store/pngs.json')
  if (!fs.existsSync(jsonPath)) return

  const pngList = JSON.parse(fs.readFileSync(jsonPath))
  const destDir = path.join(__dirname, './store')
  if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true })

  for (const { name, url } of pngList) {
    const destPath = path.join(destDir, name)
    if (fs.existsSync(destPath)) continue

    try {
      const res = await axios.get(url, { responseType: 'stream' })
      await new Promise((resolve, reject) => {
        const stream = fs.createWriteStream(destPath)
        res.data.pipe(stream)
        stream.on('finish', resolve)
        stream.on('error', reject)
      })
    } catch (e) {}
  }
} 

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms))
const bin = path.join(__dirname, 'bin')
if (!fs.existsSync(bin)) {
  fs.mkdirSync(bin, { recursive: true })
}
const tmpFileOut = path.join(__dirname,
    './bin',
    `${crypto.randomBytes(6).readUIntLE(0, 6).toString(36)}.`
  )
  const tmpFileIn = path.join(__dirname,
    './bin',
    `${crypto.randomBytes(6).readUIntLE(0, 6).toString(36)}.`
  )
  
  
function ffmpeg(buffer, args = [], ext = '', ext2 = '') {
	return new Promise(async (resolve, reject) => {
		try {
			const id = crypto.randomBytes(6).readUIntLE(0, 6).toString(36)
			let tmp = path.join(bin, id + "-in." + (ext || "bin"))
			let out = path.join(bin, id + "-out." + (ext2 || "bin"))
			await fs.promises.writeFile(tmp, buffer)
			spawn('ffmpeg', ['-y', '-i', tmp, ...args,
				out
			]).on('error', reject).on('close', async (code) => {
				try {
					if (code !== 0) return reject(new Error("ffmpeg exit " + code))
					resolve(await fs.promises.readFile(out))
				} catch (e) {
					reject(e)
				} finally {
					fs.promises.unlink(tmp).catch(() => {})
					fs.promises.unlink(out).catch(() => {})
				}
			})
		} catch (e) {
			reject(e)
		}
	})
}

async function webp2mp4(buffer) {
  const tempDir = path.join(os.tmpdir(), `webp_frames_${Date.now()}`)
  const outputPath = path.join(os.tmpdir(), `output_${Date.now()}.mp4`)

  try {
    await fs.promises.mkdir(tempDir, { recursive: true })

    const metadata = await sharp(buffer, { animated: true }).metadata()

    if (!metadata.pages || metadata.pages === 1) {
      const pngBuffer = await sharp(buffer).png().toBuffer()
      await fs.promises.writeFile(path.join(tempDir, 'frame_001.png'), pngBuffer)
    } else {
      for (let i = 0; i < metadata.pages; i++) {
        const frameBuffer = await sharp(buffer, { page: i }).png().toBuffer()
        await fs.promises.writeFile(
          path.join(tempDir, `frame_${String(i + 1).padStart(3, '0')}.png`),
          frameBuffer
        )
      }
    }

    let fps = 10
    if (metadata.delay && metadata.delay.length > 0) {
      const avgDelay = metadata.delay.reduce((a, b) => a + b, 0) / metadata.delay.length
      fps = Math.round(1000 / avgDelay)
    }

    await new Promise((resolve, reject) => {
      const ffmpegProcess = spawn('ffmpeg', [
        '-y',
        '-framerate', String(fps),
        '-i', path.join(tempDir, 'frame_%03d.png'),
        '-r', String(fps),
        '-c:v', 'libx264',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        '-preset', 'fast',
        '-crf', '23',
        outputPath
      ])

      let stderr = ''
      ffmpegProcess.stderr.on('data', (data) => { stderr += data.toString() })
      ffmpegProcess.on('error', reject)
      ffmpegProcess.on('close', (code) => {
        if (code !== 0) reject(new Error(`FFmpeg failed with code ${code}: ${stderr}`))
        else resolve()
      })
    })

    const result = await fs.promises.readFile(outputPath)
    await fs.promises.rm(tempDir, { recursive: true, force: true })
    await fs.promises.unlink(outputPath)
    return result

  } catch (error) {
    await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {})
    await fs.promises.unlink(outputPath).catch(() => {})
    throw error
  }
}

function mySudo() {
  let s = config().SUDO || ''
  if (s === 'null' || s === 'false' || !s) return []
  return s.replaceAll(' ', '').split(/[,|]/)
}

function myMods() {
  let m = config().MODS || ''
  if (m === 'null' || m === 'false' || !m) return []
  return m.replaceAll(' ', '').split(/[,|]/)
}

function cutAudio(buff,start,end){
	let buf
const media = fs.writeFileSync(path.join(bin, 'cut.mp3'), buff)
	ff(media)
  .setStartTime('00:'+start)
  .setDuration(end)
  .output(path.join(bin, "ouputcut.mp3"))
  .on('end', function(err) {
    if(!err) {
	buf = fs.readFileSync(path.join(bin, "ouputcut.mp3"))
	}
  })
  .on('error', err => buf = false)
  return buf
}

function cutVideo(buff,start,end){
	let buf
const media = fs.writeFileSync(path.join(bin, 'cut.mp3'), buff)
	ff(media)
  .setStartTime('00:'+start)
  .setDuration(end)
  .output(path.join(bin, "ouputcut.mp4"))
  .on('end', function(err) {
    if(!err) {
	buf = fs.readFileSync(path.join(bin, "ouputcut.mp4"))
	}
  })
  .on('error', err => buf = false)
  return buf
}

async function processAudio(m, effect, options) {
    fs.mkdirSync(bin, { recursive: true })
    const buf = await m.client.downloadMediaMessage(m.quoted)
    const inputPath = path.join(bin, `${effect}-in-${Date.now()}`)
    fs.writeFileSync(inputPath, buf)
    const outputPath = path.join(bin, `${effect}-${Date.now()}.mp3`)
    return new Promise((resolve, reject) => {
        ffpeg(inputPath)
            .outputOptions(options)
            .save(outputPath)
            .on('error', (err) => {
            console.error(err)
                try { fs.unlinkSync(inputPath) } catch {}
                reject(`${err}`)
            })
            .on('end', async () => {
                resolve(outputPath)
                fs.unlinkSync(inputPath)
            })
    })
}

const KORD_CDN = (process.env.KORD_CDN_URL || 'https://cdn.kordai.tech').replace(/\/$/, '')
const KORD_CDN_FALLBACK = (process.env.KORD_CDN_FALLBACK_URL || KORD_CDN).replace(/\/$/, '')

async function cdnUploadPost(endpoint, formData) {
  const bases = KORD_CDN === KORD_CDN_FALLBACK ? [KORD_CDN] : [KORD_CDN, KORD_CDN_FALLBACK]
  let lastErr
  for (const base of bases) {
    try {
      const res = await axios.post(`${base}${endpoint}`, formData, {
        headers: {
          "X-API-Key": "kordAi.key",
          ...formData.getHeaders(),
        },
        timeout: 30000,
      })
      return { res, base }
    } catch (e) {
      lastErr = e
      console.error(`cdn upload via ${base} failed, trying next: ${e.message}`)
    }
  }
  throw lastErr
}

async function upload(bufferOrPath, type = "normal") {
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
      throw new Error("Invalid file input. Provide a buffer or a valid file path.")
    }
    const uploadUrl =
      type === "normal"
        ? "/upload"
        : "/temp-upload"

    const { res: response, base } = await cdnUploadPost(uploadUrl, formData)
    if (response.data?.data?.filename) {
      return `${base}/serve/${response.data.data.filename}`
    } else {
      throw new Error("Upload failed: No filename returned from server.")
    }
  } catch (error) {
    throw new Error(`Upload error: ${error.response?.data || error.message}`)
  }
}


function toAudio(buffer, ext) {
  return ffmpeg(
    buffer,
    ["-vn", "-ac", "2", "-b:a", "128k", "-ar", "44100", "-f", "mp3"],
    ext,
    "mp3"
  )
}

function toPTT(buffer, ext) {
	return ffmpeg(buffer, ['-vn', '-c:a', 'libopus', '-b:a', '128k', '-vbr', 'on', '-compression_level', '10'], ext || 'mp3', 'opus')
}


const cache = new Map()
const CACHE_TTL = 5 * 60 * 1000

async function cached(key, fn) {
    const item = cache.get(key)
    if (item && Date.now() - item.time < CACHE_TTL) return item.data
    
    try {
        const data = await fn()
        cache.set(key, { data, time: Date.now() })
        return data
    } catch (error) {
        return item?.data || false
    }
}

async function getMeta(client, chat) {
  const key = `meta:${chat}`
  const item = cache.get(key)
  if (item && Date.now() - item.time < 20000) return item.data


  try {
    const data = await client.groupMetadata(chat)
    cache.set(key, { data, time: Date.now() })
    return data
  } catch (error) {
    return item?.data
  }
}

async function lidToJid(sock, groupJid, lid) {
  if (!lid) return null
  if (lid.endsWith("@s.whatsapp.net")) return lid
  
  const lidJids = await getData('lidJids') || {}
  if (lidJids[lid]) return lidJids[lid]
  
  try {
    const metadata = await getMeta(sock, groupJid)
    for (let p of metadata.participants) {
      if (p.id === lid) return p.jid || p.phoneNumber
    }
  } catch (error) {
    console.log("Failed to get metadata, lid not found")
  }
  
  return null
}

async function getAdmins(client, chat) {
    return cached(`admins:${chat}`, async () => {
        const meta = await getMeta(client, chat)
        return meta.participants
            .filter(p => p.admin !== null)
            .flatMap(p => [p.jid, p.phoneNumber, p.lid, p.id].filter(Boolean))
    })
}

async function isAdmin(m) {
    if (!m.isGroup) return false
    return cached(`admin:${m.chat}:${m.sender}`, async () => {
        const admins = await getAdmins(m.client, m.chat)
        return admins.includes(m.sender) || admins.includes(m.senderPn) || admins.includes(m.lid)
    })
}

async function isBotAdmin(m) {
    if (!m.isGroup) return false
    return cached(`bot:${m.chat}:${m.user.jid}`, async () => {
        const admins = await getAdmins(m.client, m.chat)
        return admins.includes(m.user.jid) || admins.includes(m.user.lid) || admins.includes(m.client?.user?.id)
    })
}

async function isadminn(m, user) {
    if (!m.isGroup) return false
    return cached(`admin:${m.chat}:${user}`, async () => {
        const admins = await getAdmins(m.client, m.chat)
        return admins.includes(user)
    })
}

const { isUrl } = require("./tools.js") 

   async function webp2png(source) {
  let form = new FormData()
  let isUrl = typeof source === "string" && /https?:\/\//.test(source)
  
  if (isUrl) {
    form.append("new-image-url", source)
    form.append("new-image", Buffer.alloc(0))
  } else {
    const buffer = Buffer.isBuffer(source) ? source : Buffer.from(source)
    form.append("new-image", buffer, "image.webp")
    form.append("new-image-url", "")
  }
  
  let res = await axios.post("https://s6.ezgif.com/webp-to-png", form, {
    headers: form.getHeaders()
  })
  
  let $ = cheerio.load(res.data)
  let form2 = new FormData()
  let obj = {}
  
  $("form input[name]").each((i, input) => {
    const name = $(input).attr('name')
    const value = $(input).attr('value') || ''
    obj[name] = value
    form2.append(name, value)
  })
  
  let res2 = await axios.post(`https://ezgif.com/webp-to-png/${obj.file}`, form2, {
    headers: form2.getHeaders()
  })
  
  let $2 = cheerio.load(res2.data)
  const imgSrc = $2("div#output > p.outfile > img").attr('src')
  
  if (!imgSrc) throw new Error("Converted image not found in response")
  
  return new URL(imgSrc, res2.config.url).toString()
}


  
function parsedJid(text) {
    if (typeof text !== "string") return null
    const match = text.match(/[0-9]+(-[0-9]+|)(@g.us|@s.whatsapp.net|@lid)/g)
    if (match) return match.length === 1 ? match[0] : match
    const num = text.replace(/\D/g, "")
    return num.length >= 7 ? num + "@s.whatsapp.net" : null
}

function parseJid(text) {
  const matches = String(text).match(/[0-9]+(-[0-9]+|)@(g.us|s.whatsapp.net|lid)/g)
  return matches ? matches : []
}
const PREFIX = config().PREFIX

const prefix = (!PREFIX || PREFIX == 'false' || PREFIX == 'null') ? "" : (PREFIX.includes('[') && PREFIX.includes(']')) ? (() => {
  const content = (PREFIX.match(/\[([^\]]+)\]/) || [])[1] || PREFIX.trim()
  const options = content.split('').filter(Boolean)
  return options[Math.floor(Math.random() * options.length)].trim()
})() : PREFIX.replace(/^["']|["']$/g, '').trim() 


const wtype = (!config().WORKTYPE || config().WORKTYPE.toLowerCase().trim() !== 'public') ? 'yes' : 'no'

const getWtype = () => {
  const worktype = config().WORKTYPE
  return !worktype || worktype.toLowerCase().trim() !== 'public' ? 'yes' : 'no'
}
function extractUrlsFromString(text) {
		if (!text) return false
		const regexp = /https?:\/\/(www\.)?[-a-zA-Z0-9@:%._\+~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b([-a-zA-Z0-9()'@:%_\+.~#?!&//=]*)/gi
		let urls = text.match(regexp)
		if (urls) {
			return urls
		} else {
			return false
		}
	}

async function changeFont(text, font) {
          if (typeof text !== 'string' || typeof font !== 'string') {
            throw new Error("Both 'text' and 'font' must be of type string.")
          }
          const fontMap = fonts[font]
          if (!fontMap) {
            throw new Error(`Font '${font}' is not available in fonts list.`)
          }
          await delay(10)
          return text.split('').map((char) => fontMap[char] || char).join('')
        }

const formatVal = (val, q) => {
  if (typeof val === 'string') {
    return `${q}${val.replace(/'/g, "\\'").replace(/"/g, '\\"')}${q}`
  }
  if (Array.isArray(val)) {
    return `[${val.map(item => formatVal(item, q)).join(', ')}]`
  }
  if (typeof val === 'boolean' || val === 'true' || val === 'false') {
    return val.toString()
  }
  return val
}

const updateConfig = async (key, val, options = {}) => {
  const fss = require('fs/promises')
  const path = require('path')
  
  const { replace = false, remove = false } = options
  const configPath = path.join(__dirname, "../config.js")
  
  let data
  try {
    data = await fss.readFile(configPath, 'utf8')
  } catch (err) {
    throw new Error(`Read error: ${err.message}`)
  }
  
  const formatVal = (val) => {
    if (val === null) return 'null'
    if (val === undefined) return 'undefined'
    if (typeof val === 'boolean') return val.toString()
    if (typeof val === 'string') return `"${val}"`
    if (Array.isArray(val)) return `[${val.map(item => formatVal(item)).join(', ')}]`
    if (typeof val === 'object') return JSON.stringify(val)
    return val.toString()
  }
  
  const moduleExportsMatch = data.match(/module\.exports\s*=\s*{/)
  if (!moduleExportsMatch) {
    throw new Error("No module.exports object found")
  }
  
  const startIndex = moduleExportsMatch.index + moduleExportsMatch[0].length
  let braceCount = 1
  let endIndex = startIndex
  
  for (let i = startIndex; i < data.length && braceCount > 0; i++) {
    if (data[i] === '{') {
      braceCount++;
    } else if (data[i] === '}') {
      braceCount--;
    }
    endIndex = i;
  }
  
  const configContent = data.slice(startIndex, endIndex)
  const beforeConfig = data.slice(0, startIndex)
  const afterConfig = data.slice(endIndex)
  
  const lines = configContent.split('\n')
  const keyIndex = lines.findIndex(line => {
    const trimmed = line.trim()
    return trimmed.startsWith(`${key}:`) || trimmed.startsWith(`${key} :`)
  })
  
  let newConfigContent
  
  if (remove) {
    if (keyIndex !== -1) {
      lines.splice(keyIndex, 1)
      
      for (let i = 0; i < lines.length; i++) {
        const current = lines[i].trim()
        const next = lines[i + 1]?.trim()
        
        if (current && !current.endsWith(',') && next && !next.startsWith('}') && current !== '') {
          lines[i] = lines[i].replace(current, current + ',')
        }
        
        if (current.endsWith(',') && next && next.startsWith('}')) {
          lines[i] = lines[i].replace(/,\s*$/, '')
        }
      }
      
      newConfigContent = lines.join('\n')
    } else {
      newConfigContent = configContent
    }
  } else {
    const envKey = `process.env.${key}`
    const fmtVal = formatVal(val)
    const newLine = `    ${key}: ${envKey} || ${fmtVal}`
    
    if (keyIndex !== -1 && replace) {
      lines[keyIndex] = newLine + ','
      
      const lastPropIndex = lines.findLastIndex(line => {
        const trimmed = line.trim()
        return trimmed && !trimmed.startsWith('}') && trimmed.includes(':')
      })
      if (lastPropIndex !== -1) {
        lines[lastPropIndex] = lines[lastPropIndex].replace(/,\s*$/, '')
      }
      
      newConfigContent = lines.join('\n')
    } else if (keyIndex !== -1 && !replace) {
      const currentLine = lines[keyIndex].trim()
      const defaultMatch = currentLine.match(/\|\|\s*(.+?)(?=,|$)/)
      if (defaultMatch) {
        const updatedLine = currentLine.replace(/(\|\|\s*)(.+?)(?=,|$)/, `$1${fmtVal}`)
        lines[keyIndex] = `    ${updatedLine}`
      } else {
        const cleanLine = currentLine.replace(/,\s*$/, '')
        lines[keyIndex] = `    ${cleanLine} || ${fmtVal}`
      }
      
      const lastPropIndex = lines.findLastIndex(line => {
        const trimmed = line.trim()
        return trimmed && !trimmed.startsWith('}') && trimmed.includes(':')
      })
      for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i].trim()
        if (trimmed.includes(':')) {
          if (i === lastPropIndex) {
            lines[i] = lines[i].replace(/,\s*$/, '')
          } else if (!lines[i].trim().endsWith(',')) {
            lines[i] = lines[i] + ','
          }
        }
      }
      
      newConfigContent = lines.join('\n')
    } else {
      const lastPropIndex = lines.findLastIndex(line => {
        const trimmed = line.trim()
        return trimmed && !trimmed.startsWith('}') && trimmed.includes(':')
      })
      
      if (lastPropIndex !== -1) {
        if (!lines[lastPropIndex].trim().endsWith(',')) {
          lines[lastPropIndex] += ','
        }
        lines.splice(lastPropIndex + 1, 0, newLine)
      } else {
        const insertIndex = lines.findIndex(line => line.trim() === '') || 0
        lines.splice(insertIndex, 0, newLine)
      }
      
      newConfigContent = lines.join('\n')
    }
  }
  
  newConfigContent = newConfigContent
    .replace(/\n\s*\n\s*\n/g, '\n\n')
    .replace(/,\s*\n\s*}/g, '\n}')
    .replace(/^\s*,/gm, '')
  
  const newData = beforeConfig + newConfigContent + afterConfig
  
  try {
    await fss.writeFile(configPath, newData, 'utf8')
    return { 
      success: true, 
      path: configPath, 
      key, 
      value: remove ? undefined : val,
      action: remove ? 'removed' : (replace ? 'replaced' : 'updated')
    }
  } catch (err) {
    throw new Error(`Write error: ${err.message}`)
  }
}
const audioCut = (infile, start, end, filename = "cutted") => new Promise((resolve, reject) => {
  ffpeg(infile)
    .setStartTime(start)
    .setDuration(end - start)
    .save(filename + ".mp3")
    .on("error", (e) => reject(new Error(e.message)))
    .on("end", () => {
      const file = fs.readFileSync(filename + ".mp3")
      resolve({
        data: file,
        path: filename + ".mp3"
      })
    })
})

const getUrl = (url) => {
	return url.match(
		new RegExp(
			/https?:\/\/(www\.)?[-a-zA-Z0-9@:%._+~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b([-a-zA-Z0-9()@:%_+.~#?&/=]*)/,
			"gi"
		)
	)
}

async function sleep(ms) {
    return new Promise((resolve) =>{ setTimeout (resolve, ms)})
}

function rand() {
  const chars = 'abcdefghijklmnopqrstuvwxyz'
  return Array.from({ length: 7 }, () => chars[Math.floor(Math.random() * chars.length)]).join('')
}

function formatTime(seconds) {
  seconds = Number(seconds)
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const secs = Math.floor(seconds % 60)
  const parts = []
  if (days > 0) parts.push(`${days} day${days > 1 ? 's' : ''}`)
  if (hours > 0) parts.push(`${hours} hour${hours > 1 ? 's' : ''}`)
  if (minutes > 0) parts.push(`${minutes} minute${minutes > 1 ? 's' : ''}`)
  parts.push(`${secs} second${secs !== 1 ? 's' : ''}`)

  return parts.join(" ")
}
function timeAgo(date) {
  const now = new Date()
  const seconds = Math.floor((now - date) / 1000)
  if (seconds < 60) return seconds === 1 ? '1 second ago' : `${seconds} seconds ago`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`
  const days = Math.floor(hours / 24)
  return days === 1 ? '1 day ago' : `${days} days ago`
}

async function dBinary(str) {
  var newBin = str.split(" ")
  var binCode = []
  for (i = 0; i < newBin.length; i++) {
    binCode.push(String.fromCharCode(parseInt(newBin[i], 2)))
  }
  return binCode.join("")
}

function MediaUrls(text) {
        let array = []
        const regexp = /https?:\/\/(www\.)?[-a-zA-Z0-9@:%._\+~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b([-a-zA-Z0-9()'@:%_\+.~#?!&//=]*)/gi
        let urls = text.match(regexp)
        if (urls) {
                urls.map(url => {
                        if (['jpg', 'jpeg', 'png', 'gif', 'mp4', 'webp'].includes(url.split('.').pop().toLowerCase())) {
                                array.push(url)
                        }
                })
                return array
        } else {
                return false
        }
}


const NEKOS_BASE = 'https://nekos.life/api/v2/img'

const VALID_CATEGORIES = new Set([
  'ngif', 'hug', 'gecg', 'pat', 'cuddle', 'meow', 'tickle',
  'gasm', 'goose', 'lewd', 'v3', 'spank', 'feed', 'slap',
  'wallpaper', 'neko', 'lizard', 'woof', 'fox_girl', '8ball',
  'kiss', 'avatar', 'waifu', 'smug'
])

async function fetchWaifu(category = 'neko') {
  if (!VALID_CATEGORIES.has(category)) {
    throw new Error(`Invalid category "${category}". Valid: ${[...VALID_CATEGORIES].join(', ')}`)
  }

  const gifPath = path.join(__dirname, './bin/temp.gif')
  const mp4Path = path.join(__dirname, './bin/temp.mp4')

  try {
    const { data } = await axios.get(`${NEKOS_BASE}/${category}`)
    if (!data.url) {
      throw new Error('No URL in nekos.life response')
    }

    const imageUrl = data.url
    const fileExtension = imageUrl.split('.').pop().toLowerCase()

    if (fileExtension === 'gif') {
      const { data: gifBuffer } = await axios.get(imageUrl, { responseType: 'arraybuffer' })
      fs.writeFileSync(gifPath, Buffer.from(gifBuffer))

      await new Promise((resolve, reject) => {
        ffpeg(gifPath)
          .output(mp4Path)
          .noAudio()
          .videoCodec('libx264')
          .size('320x240')
          .outputOptions('-pix_fmt yuv420p')
          .outputOptions('-movflags faststart')
          .outputOptions('-t 5')
          .on('end', resolve)
          .on('error', reject)
          .run()
      })

      const mp4Buffer = fs.readFileSync(mp4Path)
      fs.unlinkSync(gifPath)
      fs.unlinkSync(mp4Path)
      return { gif: true, buff: mp4Buffer }

    } else {
      return { gif: false, buff: imageUrl }
    }

  } catch (error) {
    console.error('Error in fetchWaifu:', error)
    throw error
  }
}
    
    async function eBinary(str = ''){    
    let res = ''
    res = str.split('').map(char => {       
    return char.charCodeAt(0).toString(2)  
     }).join(' ')
    return res
    }
    
function toBoolean(thing) {
  if (!thing) return false
  const str = String(thing).toLowerCase()
  if (['false', 'null', 'off', 'no'].includes(str)) return false
  if (['true', 'on', 'yes'].includes(str)) return true
  return Boolean(thing)
}

const saveFilter = async (m, text, key) => {
  let db = await getData(key) || {}
  let id = key === "gfilter" ? m.chat : "pm"
  db[id] = db[id] || {}

  if (!m.quoted) return await m.send("reply to a message to set as response")
  if (!text) return await m.send(`provide a keyword\nexample: ${m.body} hello (reply to message)`)

  let entry = {}

  if (m.quoted.media) {
    let file = await m.quoted.download()
    entry = {
      type: m.quoted.mtype,
      mimetype: m.quoted.mimetype,
      file: file.toString("base64"),
      caption: m.quoted.text || ""
    }
  } else {
    entry = {
      msg: m.quoted.text,
      sender: m.sender
    }
  }

  db[id][text.toLowerCase()] = entry
  await storeData(key, db)
  await m.send(`${key === "gfilter" ? "Group" : "PM"} filter set for: ${text}`)
}

const listFilters = async (m, key) => {
  let db = await getData(key) || {}
  let id = key === "gfilter" ? m.chat : "pm"
  let filters = db[id] || {}
  let keys = Object.keys(filters)
  if (!keys.length) return await m.send(`No ${key === "gfilter" ? "group" : "PM"} filters set`)
  return await m.send(`${key === "gfilter" ? "Group" : "PM"} filters:\n${keys.join("\n")}`)
}

const removeFilter = async (m, text, key) => {
  let db = await getData(key) || {}
  let id = key === "gfilter" ? m.chat : "pm"
  if (!db[id] || !db[id][text.toLowerCase()]) return await m.send(`No ${key === "gfilter" ? "group" : "PM"} filter found for ${text}`)
  delete db[id][text.toLowerCase()]
  await storeData(key, db)
  await m.send(`${key === "gfilter" ? "Group" : "PM"} filter removed for: ${text}`)
}

function check(word) {
    let regex = new RegExp('\n' + word +'\n')
            if (languageRegex.match(regex)) {
                return true
            }
    return false
}


if (!global.activeTimers) {
  global.activeTimers = new Map()
}

const activeTimers = global.activeTimers

async function restoreMuteTimers(client) {
  if (!client) {

    return
  }
  

  
  try {
    const muteData = await getData("mute_timers") || {}
    const now = Date.now()
    const chatIds = Object.keys(muteData)
    

    
    for (const [chatJid, data] of Object.entries(muteData)) {
      if (activeTimers.has(chatJid)) {

        continue
      }
      
      const timeLeft = data.unmuteTime - now
      
      if (timeLeft <= 0) {

      /*  try {
          const meta = await client.groupMetadata(chatJid).catch(() => null)
          if (meta) {
            if (data.type === "timer_mute" && meta.announce === true) {
              await client.groupSettingUpdate(chatJid, "not_announcement")
              await client.sendMessage(chatJid, { text: "✓ Group Unmuted (scheduled)" })
            } else if (data.type === "timer_unmute" && meta.announce === false) {
              await client.groupSettingUpdate(chatJid, "announcement")
              await client.sendMessage(chatJid, { text: "✓ Group Muted (scheduled)" })
            }
          }
        } catch (error) {

        } 
        */
        delete muteData[chatJid]
        await storeData("mute_timers", muteData)
        continue
      }
      

      
      const timerId = setTimeout(async () => {
        try {
          const meta = await client.groupMetadata(chatJid).catch(() => null)
          if (meta) {
            if (data.type === "timer_mute" && meta.announce === true) {
              await client.groupSettingUpdate(chatJid, "not_announcement")
              await client.sendMessage(chatJid, { text: "✓ Group Unmuted" })
            } else if (data.type === "timer_unmute" && meta.announce === false) {
              await client.groupSettingUpdate(chatJid, "announcement")
              await client.sendMessage(chatJid, { text: "✓ Group Muted" })
            }
          }
          
          const currentData = await getData("mute_timers") || {}
          if (currentData[chatJid]) {
            delete currentData[chatJid]
            await storeData("mute_timers", currentData)
          }
          activeTimers.delete(chatJid)
          
        } catch (error) {

        }
      }, timeLeft)
      
      activeTimers.set(chatJid, timerId)
    }
    

    
  } catch (error) {

  }
}





const ALLOWED_DOMAINS = ["plugins.kordai.tech", "plugins.kordai.tech", "plugins.kord-ai.web.id"]
const PLUGIN_HOSTS = ["plugins.kordai.tech", "plugins.kordai.tech", "plugins.kord-ai.web.id"]
const CMD_DIR = path.join(__dirname, "../cmds")

function isAllowedDomain(url) {
  try {
    const parsed = new URL(url)
    return ALLOWED_DOMAINS.includes(parsed.host)
  } catch {
    return false
  }
}

async function installPlugin(m, match) {
  const input = match || m.quoted?.text?.trim()
  if (!input || !isUrl(input)) {
    return await m.send("send a valid plugin url")
  }

  const arr = await extractUrlsFromString(input)

  for (const element of arr) {
    if (!isAllowedDomain(element)) {
      await m.send(`only plugins from ${ALLOWED_DOMAINS.join(" or ")} can be installed`)
      continue
    }

    let rawUrl

    try {
      const parsed = new URL(element)
      
      if (PLUGIN_HOSTS.includes(parsed.host)) {
        rawUrl = parsed.toString().includes("/raw")
          ? parsed.toString()
          : parsed.toString().replace("/plugin/", "/api/plugin/") + "/raw"
      } else {
        rawUrl = parsed.toString()
      }
    } catch {
      return await m.send("invalid url")
    }

    try {
      const { data, status } = await axios.get(rawUrl)
      if (status !== 200) return await m.send("plugin fetch failed")

      let pluginCode = data?.code || data
      const cmdMatch = pluginCode.match(/cmd:\s*["'](.*?)["']/)
      const pluginName = cmdMatch ? cmdMatch[1].trim().replace(/['"]/g, '') : null
      const file = (pluginName || "__" + Math.random().toString(36).substring(8)) + ".js"
      const filePath = path.join(CMD_DIR, file)

      fs.writeFileSync(filePath, pluginCode)

      try {
        require(path.join(CMD_DIR, file))
      } catch (e) {
        fs.unlinkSync(filePath)
        return await m.send("invalid plugin\n\n" + util.format(e))
      }

      const isEvent = pluginCode.includes("kord({") && pluginCode.includes("on:")
      const pluginMeta = {
        name: pluginName || file.replace(".js", ""),
        url: rawUrl,
        type: isEvent ? "event" : "cmd"
      }

      const former = await getData("plugins") || []
      await storeData("plugins", [...former, pluginMeta])

      await m.send(pluginMeta.name === pluginName ? `plugin "${pluginName}" installed` : "plugin installed")
      await sleep(1500)
    } catch (er) {
      await m.send(`plugin fetch failed\n\n${er}`)
    }
  }
}

async function removePlugin(m, match) {
  if (!match) return await m.send("provide plugin name or url to remove")

  const plugins = await getData("plugins") || []
  if (!plugins.length) return await m.send("no external plugins installed")

  const input = match.trim()
  let norm = input
  
  if (PLUGIN_HOSTS.some(h => norm.includes(h)) && !norm.includes("/raw")) {
    norm = norm.replace("/plugin/", "/api/plugin/") + "/raw"
  }
  
  let toRemove = plugins.find(p => p.name === input || p.url === norm)

  if (!toRemove) return await m.send("plugin not found or not installed via url")

  const file = toRemove.name + ".js"
  const filePath = path.join(CMD_DIR, file)

  try {
    if (fs.existsSync(filePath)) {
      delete require.cache[require.resolve(path.join(CMD_DIR, file))]
      fs.unlinkSync(filePath)
    }

    const filtered = plugins.filter(p => p.name !== toRemove.name)
    await storeData("plugins", filtered)

    await m.send(`plugin "${toRemove.name}" removed`)
  } catch (e) {
    await m.send("remove failed\n\n" + util.format(e))
  }
}

async function listPlugins(m) {
  try {
    const data = await getData("plugins") || []
    if (!data.length) return await m.send("no plugins installed")
    
    const list = data.map((p, i) => {
      const mark = p.type === "event" ? " (event)" : ""
      return `${i + 1}. ${p.name}${mark} → ${p.url}`
    }).join("\n")
    
    await m.send("```" + list + "```")
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
}

const SUPABASE_PROJECT = 'pgxqjqkmvprwhsuuolda';
const SUPABASE_ANON_BEARER = 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBneHFqcWttdnByd2hzdXVvbGRhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NDYwMTM4NzcsImV4cCI6MjA2MTU4OTg3N30.qGW5OG_b9aPAFd3kFbjm1gWFg8I0i_rvvLn9a3dPPTY';
const STORAGE_ENDPOINT = `https://${SUPABASE_PROJECT}.storage.supabase.co/storage/v1/upload/resumable`;
const FUNCTIONS_BASE = `https://${SUPABASE_PROJECT}.supabase.co/functions/v1`;
const MAX_FILE_SIZE = 0xc0000000;
const ACCEPT_EXTS = new Set(['.m4a','.mp3','.wav','.ogg','.flac','.aac','.wma','.aiff','.opus','.webm','.mp4','.mov','.avi','.mkv','.wmv','.m4v']);

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function isAcceptedFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return ACCEPT_EXTS.has(ext);
}

function sanitizeFilename(filename) {
  const ext = path.extname(filename);
  const base = path.basename(filename, ext)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .substring(0, 100) || 'audio';
  return `${base}_${Date.now()}${ext}`;
}

function contentTypeFromExt(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const map = {
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.ogg': 'audio/ogg',
    '.flac': 'audio/flac',
    '.opus': 'audio/ogg',
    '.webm': 'audio/webm',
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.avi': 'video/x-msvideo',
    '.mkv': 'video/x-matroska',
    '.wmv': 'video/x-ms-wmv',
    '.m4v': 'video/x-m4v',
    '.wma': 'audio/x-ms-wma',
    '.aiff': 'audio/aiff'
  };
  return map[ext] || 'application/octet-stream';
}

function makeAnonymousSessionId() {
  return `anon_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
}

async function uploadFile(filePath, objectName) {
  const stat = fs.statSync(filePath);
  if (stat.size >= MAX_FILE_SIZE) throw new Error('File too large, max is 3GB');

  const file = fs.createReadStream(filePath);

  return new Promise((resolve, reject) => {
    const upload = new Upload(file, {
      endpoint: STORAGE_ENDPOINT,
      retryDelays: [0, 3000, 5000, 10000, 20000],
      headers: {
        authorization: SUPABASE_ANON_BEARER,
        'x-upsert': 'true'
      },
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      metadata: {
        bucketName: 'user-temp-files',
        objectName,
        contentType: contentTypeFromExt(filePath),
        cacheControl: '3600'
      },
      chunkSize: 6291456,
      onError: reject,
      onSuccess: () => resolve(objectName)
    });

    upload.findPreviousUploads()
      .then(previous => {
        if (previous.length) upload.resumeFromPreviousUpload(previous[0]);
        upload.start();
      })
      .catch(() => upload.start());
  });
}

async function initiateTranscription(filePathInBucket, locale = 'auto', anonymousSessionId = makeAnonymousSessionId()) {
  const body = {
    filePath: filePathInBucket,
    isAssembly: true,
    anonymousSessionId
  };
  if (locale && locale !== 'auto') body.locale = locale;

  const res = await fetch(`${FUNCTIONS_BASE}/att-initiate-transcription`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 429 && json.error === 'Daily limit exceeded') {
      const err = new Error('Daily limit exceeded');
      err.code = 'DAILY_LIMIT';
      throw err;
    }
    throw new Error(`Failed to initiate transcription: ${res.status} ${JSON.stringify(json)}`);
  }
  return json;
}

async function getTranscriptionOrder(orderId) {
  const res = await fetch(`${FUNCTIONS_BASE}/get-att-transcription-order`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId })
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Failed to get transcription order: ${res.status} ${JSON.stringify(json)}`);
  return json;
}

async function waitForTranscription(orderId, { maxPolls = 120, intervalMs = 5000 } = {}) {
  let retries = 0;
  for (let poll = 0; poll < maxPolls; poll++) {
    try {
      const result = await getTranscriptionOrder(orderId);
      if (result.success && result.status === 'completed') return result;
      if (result.success && (result.status === 'processing' || result.status === 'processing_file')) {
        await sleep(intervalMs);
        continue;
      }
      if (result.success === false || result.status === 'error') {
        throw new Error(result.error || 'Transcription failed');
      }
      if (result.error) throw new Error(result.error);
      throw new Error(`Unknown transcription status: ${JSON.stringify(result)}`);
    } catch (error) {
      if (retries < 3) {
        retries += 1;
        await sleep(2000);
        continue;
      }
      throw error;
    }
  }
  throw new Error('Transcription timeout');
}

function toSeconds(ms) {
  return typeof ms === 'number' ? ms / 1000 : null;
}

function normalizeSegments(blocks = []) {
  return blocks.map((block, index) => ({
    index,
    text: block.text || '',
    speaker: block.Speaker || null,
    startMs: typeof block.StartTime === 'number' ? block.StartTime : null,
    endMs: typeof block.EndTime === 'number' ? block.EndTime : null,
    start: toSeconds(block.StartTime),
    end: toSeconds(block.EndTime),
    voiceStartMs: typeof block.VoiceStart === 'number' ? block.VoiceStart : null,
    voiceEndMs: typeof block.VoiceEnd === 'number' ? block.VoiceEnd : null
  }));
}

function buildTranscriptText(segments = []) {
  return segments
    .map(segment => segment.text.trim())
    .filter(Boolean)
    .join(' ')
    .trim();
}


const { extractLinks, isPermitted, messageText, handleAntilink, handleAntilinkEdit } = (function () {
const { getData, storeData } = require('./db')
const handled = globalThis[Symbol.for('kord.antilink.handled.v1')] ||= new Map()

function extractLinks(text) {
  if (typeof text !== 'string') return []
  const pattern = /(?:https?:\/\/[^\s<>"\x27`]+)|(?<![\p{L}\p{N}_@.\-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})(?::\d{1,5})?(?:[/?#][^\s<>"'`]*)?(?![\p{L}\p{N}_@\-])/giu
  return Array.from(text.matchAll(pattern), match => match[0].replace(/[.,!?;:)\]}]+$/, '')).filter(l => !/\.(js|ts|py|json|zip|jpg|png|mp3|mp4|txt|md|html|css)$/i.test(l))
}

function isPermitted(link, permitted) {
  try {
    const parse = value => new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`)
    const url = parse(link)
    const allowed = parse(String(permitted).trim())
    const host = value => value.toLowerCase().replace(/^www\./, '').replace(/\.$/, '')
    const target = host(url.hostname), allowHost = host(allowed.hostname)
    if (target !== allowHost && !target.endsWith(`.${allowHost}`)) return false
    const allowPath = allowed.pathname.replace(/\/$/, '')
    if (allowPath && url.pathname !== allowPath && !url.pathname.startsWith(`${allowPath}/`)) return false
    if (allowed.search && url.search !== allowed.search) return false
    if (allowed.hash && url.hash !== allowed.hash) return false
    return true
  } catch { return false }
}

function messageText(content, depth = 0) {
  if (!content || typeof content !== 'object' || depth > 10) return ''
  const fields = [content.conversation, content.extendedTextMessage?.text,
    content.imageMessage?.caption, content.videoMessage?.caption, content.documentMessage?.caption]
  for (const type of ['pollCreationMessage', 'pollCreationMessageV2', 'pollCreationMessageV3']) {
    const poll = content[type]
    if (poll) fields.push(poll.name, ...(poll.options || []).map(option => option.optionName))
  }
  for (const wrapper of ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2',
    'viewOnceMessageV2Extension', 'documentWithCaptionMessage', 'editedMessage']) {
    if (content[wrapper]?.message) fields.push(messageText(content[wrapper].message, depth + 1))
  }
  if (content.protocolMessage?.editedMessage) fields.push(messageText(content.protocolMessage.editedMessage, depth + 1))
  return fields.filter(value => typeof value === 'string').join('\n')
}

async function handleAntilink(m, text) {
  if (!m?.isGroup || m.fromMe || m.isPollVote) return false
  const urls = extractLinks([messageText(m.message), text].filter(value => typeof value === 'string').join('\n'))
  if (!urls.length) return false
  const data = await getData('antilink') || {}
  const d = data[m.chat]
  if (!d?.active || !['delete', 'kick', 'warn'].includes(d.action)) return false
  if (await isAdmin(m) || !await isBotAdmin(m)) return false
  if (urls.every(url => (d.permitted || []).some(allowed => isPermitted(url, allowed)))) return false
  if (!m.key?.id || !m.sender) return false
  const now = Date.now()
  for (const [key, until] of handled) if (until < now) handled.delete(key)
  const token = `${m.chat}:${m.key.id}:${m.sender}`
  if (handled.has(token)) return false
  if (handled.size >= 5000) handled.delete(handled.keys().next().value)
  handled.set(token, now + 10 * 60 * 1000)
  let deleted = false
  const remove = async () => {
    const parts = [...new Set([m.key.participant, m.key.participantAlt, m.lid, m.senderPn, m.sender].filter(Boolean))]
    let lastErr
    for (const participant of parts.length ? parts : [undefined]) {
      try {
        await m.client.sendMessage(m.chat, { delete: { remoteJid: m.chat, id: m.key.id, fromMe: false, participant } })
        deleted = true
        return
      } catch (e) { lastErr = e }
    }
    throw lastErr
  }
  try {
    const mention = { mentions: [m.sender], q: false }
    if (d.action === 'kick') {
      await remove()
      await m.client.groupParticipantsUpdate(m.chat, [m.sender], 'remove')
      await m.send(`\`\`\`Links Are Not Allowed!!\`\`\`\n\`\`\`@${m.sender.split('@')[0]} kicked!\`\`\``, mention)
    } else if (d.action === 'delete') {
      await remove()
      await m.send(`\`\`\`@${m.sender.split('@')[0]} Links Are Not Allowed!!\`\`\``, mention)
    } else {
      if (!data.warnCounts) data.warnCounts = {}
      if (!data.warnCounts[m.chat]) data.warnCounts[m.chat] = {}
      const count = (data.warnCounts[m.chat][m.sender] || 0) + 1
      const max = d.warnc || 3
      await remove()
      data.warnCounts[m.chat][m.sender] = count
      if (count < max) {
        await m.send(`\`\`\`@${m.sender.split('@')[0]}\nLinks Are Not Allowed\nWarning(s): ${count}/${max}\`\`\``, mention)
      } else {
        await m.client.groupParticipantsUpdate(m.chat, [m.sender], 'remove')
        await m.send(`\`\`\`@${m.sender.split('@')[0]}\nLinks Are Not Allowed\nWarning(s): ${count}/${max}\nGoodbye!\`\`\``, mention)
        delete data.warnCounts[m.chat][m.sender]
      }
      await storeData('antilink', data)
    }
    return true
  } finally {
    if (!deleted) handled.delete(token)
  }
}

async function handleAntilinkEdit(raw, sock, store) {
  const key = raw?.key
  if (!key?.remoteJid?.endsWith('@g.us') || key.fromMe || !key.participant) return false
  let content = raw.message, editedMessage, targetId
  for (let depth = 0; content && depth < 10; depth++) {
    if (content.secretEncryptedMessage) {
      const { proto } = await zapo()
      content = await decodeSecretEdit({ ...raw, message: content }, store, proto)
      if (!content) return false
      continue
    }
    const protocol = content.protocolMessage
    if (protocol?.editedMessage) {
      if (!protocol.key?.id || (protocol.key.remoteJid && protocol.key.remoteJid !== key.remoteJid)) return false
      targetId = protocol.key.id
      editedMessage = protocol.editedMessage
      while (editedMessage?.protocolMessage?.editedMessage) editedMessage = editedMessage.protocolMessage.editedMessage
      if (editedMessage?.editedMessage?.message) editedMessage = editedMessage.editedMessage.message
      break
    }
    if (content.editedMessage?.message) {
      targetId = key.id
      editedMessage = content.editedMessage.message
      break
    }
    const wrapper = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension']
      .find(type => content[type]?.message)
    if (!wrapper) return false
    content = content[wrapper].message
  }
  if (!targetId || !extractLinks(messageText(editedMessage)).length) return false
  const edited = { ...raw, key: { ...key, id: targetId }, message: editedMessage }
  const { smsg } = require('./message')
  return handleAntilink(await smsg(sock, edited, store), '')
}
return { extractLinks, isPermitted, messageText, handleAntilink, handleAntilinkEdit }
})()

const { decodeSecretEdit } = (function () {
const { hkdfSync, createDecipheriv } = require('crypto')

function bytes(value) {
  if (Buffer.isBuffer(value)) return value
  if (value instanceof Uint8Array) return Buffer.from(value)
  if (typeof value === 'string') return Buffer.from(value, 'base64')
  if (value?.type === 'Buffer' && Array.isArray(value.data)) return Buffer.from(value.data)
  return Buffer.alloc(0)
}
const normalize = value => typeof value === 'string' ? value.replace(/:\d+(?=@)/, '') : ''
const aliases = key => [...new Set([key?.participant, key?.participantAlt].map(normalize).filter(id => /@(lid|s\.whatsapp\.net)$/.test(id)))]

async function decodeSecretEdit(raw, store, proto) {
  const outer = raw?.key
  const encrypted = raw?.message?.secretEncryptedMessage
  const type = encrypted?.secretEncType
  const enumType = proto?.Message?.SecretEncryptedMessage?.SecretEncType?.MESSAGE_EDIT
  if (type !== 'MESSAGE_EDIT' && !(Number.isInteger(type) && type === enumType)) return null
  const target = encrypted.targetMessageKey
  const chat = outer?.remoteJid
  if (!chat?.endsWith('@g.us') || outer.fromMe || !outer.participant || !target?.id) return null
  if (target.remoteJid && target.remoteJid !== chat) return null
  if (typeof store?.loadMessage !== 'function') return null

  let original
  for (const wait of [0, 100, 250, 500]) {
    if (wait) await new Promise(resolve => setTimeout(resolve, wait))
    original = await store.loadMessage(chat, target.id)
    if (original) break
  }
  if (!original || original.key?.remoteJid !== chat || original.key?.id !== target.id || original.key.fromMe) return null
  const authors = aliases(original.key)
  const editors = aliases(outer)
  if (!authors.some(id => editors.includes(id))) return null
  const secret = bytes(original.message?.messageContextInfo?.messageSecret)
  const iv = bytes(encrypted.encIv), payload = bytes(encrypted.encPayload)
  if (secret.length !== 32 || iv.length !== 12 || payload.length <= 16 || payload.length > 262144) return null

  for (const author of authors) for (const editor of editors) {
    let plaintext
    try {
      const info = Buffer.from(target.id + author + editor + 'Message Edit')
      const key = Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(32), info, 32))
      const decrypt = createDecipheriv('aes-256-gcm', key, iv)
      decrypt.setAuthTag(payload.subarray(-16))
      plaintext = Buffer.concat([decrypt.update(payload.subarray(0, -16)), decrypt.final()])
    } catch { continue }
    let message
    try { message = proto.Message.decode(plaintext) } catch { return null }
    const protocol = message.protocolMessage
    const editType = proto.Message.ProtocolMessage.Type.MESSAGE_EDIT
    if (!protocol || (protocol.type !== editType && protocol.type !== 'MESSAGE_EDIT') || !protocol.editedMessage) return null
    if (protocol.key?.id !== target.id || (protocol.key.remoteJid && protocol.key.remoteJid !== chat)) return null
    return message
  }
  return null
}
return { decodeSecretEdit }
})()

const { senderUsername, permissions } = (function () {
'use strict'

const lookupCache = new WeakMap()
const groupCache = new WeakMap()
const normalizeJid = value => typeof value === 'string' ? value.trim().replace(/:\d+(?=@)/, '') : ''
const normalizeUsername = value => typeof value === 'string' ? value.trim().replace(/^@/, '').toLowerCase() : ''

async function senderUsername(sock, { sender, aliases = [], isGroup = false, chat, fromMe = false, protocolUsername } = {}, zapoFn) {
    const ids = new Set([sender, ...aliases].map(normalizeJid).filter(Boolean))
    if (isGroup && !fromMe && normalizeUsername(protocolUsername)) return normalizeUsername(protocolUsername)
    if (isGroup) {
        let groups = groupCache.get(sock)
        if (!groups) { groups = new Map(); groupCache.set(sock, groups) }
        let entry = groups.get(chat)
        if (!entry || entry.until <= Date.now()) {
            const value = (async () => {
                let timer
                try {
                    return await Promise.race([
                        sock.groupMetadata(chat),
                        new Promise(resolve => { timer = setTimeout(() => resolve(null), 3000); timer.unref?.() })
                    ])
                } catch { return null } finally { clearTimeout(timer) }
            })()
            entry = { value, until: Date.now() + 5000 }
            groups.set(chat, entry)
            if (groups.size > 500) groups.delete(groups.keys().next().value)
        }
        const meta = await entry.value
        const participant = (meta?.participants || []).find(p =>
            [p.id, p.lid, p.jid, p.phoneNumber].some(id => ids.has(normalizeJid(id))))
        if (normalizeUsername(participant?.username)) return normalizeUsername(participant.username)
    }
    const id = [...ids].find(x => x.endsWith('@lid')) || [...ids].find(x => x.endsWith('@s.whatsapp.net'))
    if (!id || typeof sock.executeUSyncQuery !== 'function') return ''
    let cache = lookupCache.get(sock)
    if (!cache) { cache = new Map(); lookupCache.set(sock, cache) }
    const saved = cache.get(id)
    if (saved && saved.until > Date.now()) return saved.value
    const value = (async () => {
        let timer
        try {
            const { USyncQuery, USyncUser } = await zapo()
            if (!USyncQuery || !USyncUser) return ''
            const query = new USyncQuery().withUsernameProtocol().withUser(new USyncUser().withId(id))
            const result = await Promise.race([
                sock.executeUSyncQuery(query),
                new Promise(resolve => { timer = setTimeout(() => resolve(null), 5000); timer.unref?.() })
            ])
            const row = result?.list?.find(row => ids.has(normalizeJid(row.id)))
            return normalizeUsername(row?.username)
        } catch { return '' } finally { clearTimeout(timer) }
    })()
    cache.set(id, { value, until: Date.now() + 5000 })
    const username = await value
    cache.set(id, { value: username, until: Date.now() + (username ? 60000 : 5000) })
    if (cache.size > 1000) cache.delete(cache.keys().next().value)
    return username
}

function permissions_factory(normalizeJid, normalizeUsername) {
  return function permissions({ sender, aliases = [], username, config, mods = [], sudo = [] }) {
    const ids = new Set([sender, ...aliases].map(normalizeJid).filter(Boolean))
    const owner = normalizeJid(String(config.OWNER_NUMBER || ''))
    const ownerId = owner && (owner.includes('@') ? owner : `${owner}@s.whatsapp.net`)
    const ownerUsername = normalizeUsername(config.OWNER_USERNAME)
    const isOwner = Boolean((ownerId && ids.has(ownerId)) ||
        (ownerUsername && normalizeUsername(username) === ownerUsername))
    const matches = list => list.some(entry => {
        const value = normalizeJid(String(entry || ''))
        return value && value !== 'false' && value !== 'null' &&
            [...ids].some(id => id === value || (!value.includes('@') && id.split('@')[0] === value))
    })
    return { isCreator: isOwner || matches(mods), isSudo: isOwner || matches(sudo) }
  }
}
const permissions = permissions_factory(normalizeJid, normalizeUsername)
return { senderUsername, permissions }
})()

const { transcribeAudio } = (function () {
const fs = require('fs')
const path = require('path')
const fetch = require('node-fetch')
const FormData = require('form-data')

async function transcribeAudio(filePath, { locale = 'auto' } = {}) {
  const stat = await fs.promises.stat(filePath)
  if (!stat.isFile() || !stat.size) throw new Error('The audio file is empty or missing.')
  if (stat.size > 10 * 1024 * 1024) throw new Error('File is too large. Maximum upload is 10 MB.')
  const base = (process.env.KORD_API_URL || process.env.KORD_API || 'https://api.kordai.tech/api').replace(/\/$/, '')
  const form = new FormData()
  form.append('file', fs.createReadStream(filePath), { filename: path.basename(filePath), knownLength: stat.size })
  form.append('language', locale)
  const response = await fetch(`${base}/audio2text`, { method: 'POST', body: form, headers: form.getHeaders(), signal: AbortSignal.timeout(180000) })
  let result
  try { result = await response.json() } catch { throw new Error('Transcription service returned an invalid response. Please try again later.') }
  if (!response.ok || !result.success || !result.text?.trim()) throw new Error(result.message || 'Unable to transcribe this recording.')
  return result
}
return { transcribeAudio }
})()
async function transcribeATT(filePath, options = {}) {
  return transcribeAudio(filePath, options)
}


function decodeJid(jid) {
    if (!jid || typeof jid !== 'string') return jid
    const m = /^([^:@]+)(?::\d+)?@(.+)$/.exec(jid)
    return m ? `${m[1]}@${m[2]}` : jid
}

function jidNormalizedUser(jid) {
    if (!jid) return jid
    jid = decodeJid(jid)
    if (jid.endsWith('@c.us')) return jid.replace('@c.us', '@s.whatsapp.net')
    return jid
}

function jidDecode(jid) {
    if (!jid || typeof jid !== 'string') return undefined
    const m = /^([^:@]+)(?::(\d+))?@(.+)$/.exec(jid)
    if (!m) return undefined
    return { user: m[1], device: m[2] ? Number(m[2]) : undefined, server: m[3] }
}

function areJidsSameUser(a, b) {
    if (!a || !b) return false
    return decodeJid(a) === decodeJid(b)
}

const isLid = (jid) => typeof jid === 'string' && jid.endsWith('@lid')
const isGroup = (jid) => typeof jid === 'string' && jid.endsWith('@g.us')
const phoneOf = (jid) => (jid ? String(jid).split('@')[0].split(':')[0] : '')


const MEDIA_TYPES = ['image', 'video', 'audio', 'document', 'sticker']

function mediaInput(v) {
    if (Buffer.isBuffer(v) || v instanceof Uint8Array) return v
    if (v && typeof v === 'object') {
        if (v.url) return v.url // zapo MediaInput accepts string (url or path)
        if (v.stream) return v.stream
    }
    return v
}

function quoteRef(quoted) {
    if (!quoted) return undefined
    const key = quoted.key || quoted
    if (!key || !key.id) return undefined
    return {
        id: key.id,
        remoteJid: key.remoteJid,
        participant: key.participant,
        message: quoted.message || undefined,
    }
}

function ctxInfo(ci) {
    if (!ci || typeof ci !== 'object') return undefined
    const out = {}
    if (ci.mentionedJid?.length) out.mentionedJids = ci.mentionedJid
    if (ci.isForwarded) out.isForwarded = true
    if (ci.forwardingScore != null) out.forwardingScore = ci.forwardingScore
    if (ci.expiration != null) out.expirationSeconds = ci.expiration
    const { mentionedJid, isForwarded, forwardingScore, expiration, ...rest } = ci
    if (Object.keys(rest).length) out.raw = rest
    return Object.keys(out).length ? out : undefined
}

function toZapo(content, opts = {}) {
    if (typeof content === 'string') content = { text: content }
    if (!content || typeof content !== 'object') {
        throw new Error('sendMessage: empty content')
    }

    const options = {}
    const quote = quoteRef(opts.quoted)
    if (quote) options.quote = quote
    const mentions = content.mentions || opts.mentions
    if (mentions?.length) options.mentions = mentions
    if (opts.ephemeralExpiration != null) options.expirationSeconds = opts.ephemeralExpiration
    if (content.ephemeralExpiration != null) options.expirationSeconds = content.ephemeralExpiration
    if (opts.messageId) options.id = opts.messageId
    if (opts.viewOnce != null) options.viewOnce = opts.viewOnce
    else if (content.viewOnce != null) options.viewOnce = content.viewOnce
    if (opts.edit || content.edit) options.editKey = opts.edit || content.edit

    const contextInfo = ctxInfo(content.contextInfo)
    const withCtx = (c) => (contextInfo ? { ...c, contextInfo } : c)

    if (content.react) {
        return { content: { type: 'reaction', emoji: content.react.text || '', target: content.react.key }, options }
    }
    if (content.delete) {
        return { content: { type: 'revoke', target: content.delete }, options }
    }

    if (content.poll) {
        const p = content.poll
        return {
            content: withCtx({
                type: 'poll',
                name: p.name,
                options: (p.values || p.options || []).map((v) => (typeof v === 'string' ? v : v.name)),
                selectableCount: p.selectableCount ?? 1,
            }),
            options,
        }
    }

    if (content.forward) {
        const src = content.forward.message ? content.forward : { message: content.forward }
        if (!src.message) throw new Error('sendMessage: forward content has no message proto')
        options.forward = true
        return { content: src.message, options }
    }

    for (const type of MEDIA_TYPES) {
        if (content[type] != null) {
            const c = { type, media: mediaInput(content[type]) }
            if (content.caption != null) c.caption = content.caption
            if (content.mimetype) c.mimetype = content.mimetype
            if (content.fileName) c.fileName = content.fileName
            if (content.gifPlayback) c.gifPlayback = true
            if (content.ptt) c.ptt = true
            if (content.seconds != null) c.seconds = content.seconds
            if (content.width != null) c.width = content.width
            if (content.height != null) c.height = content.height
            if (content.thumbnail) c.jpegThumbnail = content.thumbnail
            return { content: withCtx(c), options }
        }
    }

    if (content.contacts) {
        const list = content.contacts.contacts || []
        return {
            content: {
                contactsArrayMessage: {
                    displayName: content.contacts.displayName,
                    contacts: list.map((c) => ({ vcard: c.vcard, displayName: c.displayName })),
                },
            },
            options,
        }
    }
    if (content.location) {
        return { content: { locationMessage: { ...content.location } }, options }
    }

    if (content.buttons || content.listMessage || content.templateButtons || content.sections) {
        throw new Error(
            'sendMessage: buttons/list/template content has no zapo typed builder yet ' +
            '(needs raw interactiveMessage proto — see MIGRATION-STATUS.md)'
        )
    }

    if (content.text != null) {
        const c = { type: 'text', text: String(content.text) }
        c.linkPreview = content.linkPreview === false ? false : true
        return { content: withCtx(c), options }
    }

    const protoKeys = Object.keys(content).filter((k) => /Message$/.test(k) || k === 'conversation')
    if (protoKeys.length) return { content, options }

    throw new Error(`sendMessage: unsupported content shape [${Object.keys(content).join(', ')}]`)
}



function getContentType(message) {
    if (!message) return undefined
    try {
        return require('zapo-js').getContentType(message)
    } catch {
        return Object.keys(message).find(k => k !== 'messageContextInfo')
    }
}

function unwrapMsg(message) {
    let m = message
    while (m) {
        const inner = m.ephemeralMessage?.message || m.viewOnceMessage?.message ||
            m.viewOnceMessageV2?.message || m.deviceSentMessage?.message || m.audioStickerMessage?.message
        if (!inner) break
        m = inner
    }
    return m
}

const stub = (name, why) => () => {
    throw new Error(`${name} is gone on zapo${why ? `, ${why}` : ''}`)
}

function wrapProto(node) {
    if (!node || (typeof node !== 'object' && typeof node !== 'function')) return node
    return new Proxy(node, {
        get(t, k) {
            if (k === 'fromObject' && !t.fromObject) return (o) => o
            if (k === 'toObject' && !t.toObject) return (o) => o
            const v = t[k]
            return (v && (typeof v === 'object' || typeof v === 'function')) ? wrapProto(v) : v
        },
    })
}




module.exports = { 
  cutAudio,
  cutVideo,
  toAudio,
  toPTT,
  isAdmin,
  isBotAdmin,
  isadminn,
  getMeta,
  cache,
  getAdmins,
  rand,
  sleep,
  webp2png,
  webp2mp4,
  parsedJid,
  prefix,
  wtype,
  getWtype,
  extractUrlsFromString,
  getUrl,
  updateConfig,
  changeFont,
  MediaUrls,
  audioCut,
  processAudio,
  formatTime,
  fetchWaifu,
  parseJid,
  mySudo,
  myMods,
  eBinary,
  dBinary,
  timeAgo,
  toBoolean,
  lidToJid,
  dlPngs,
  listFilters,
  saveFilter,
  removeFilter,
  check,
  zapo, decodeJid, jidNormalizedUser, jidDecode, areJidsSameUser, isLid, isGroup, phoneOf, toZapo, quoteRef, ctxInfo, mediaInput, getContentType, unwrapMsg,
  restoreMuteTimers,
  installPlugin,
  removePlugin,
  listPlugins,
  transcribeATT,
  extractLinks,
  isPermitted,
  messageText,
  handleAntilink,
  handleAntilinkEdit,
  decodeSecretEdit,
  senderUsername,
  permissions,
  transcribeAudio
}