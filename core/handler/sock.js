const fs = require('fs')
const path = require('path')
const axios = require('axios')
const FileType = require('file-type')

const { getBuffer } = require('../tools')
const { rand } = require('../func')
const { getPlatformInfo } = require('../dclient')
const { imageToWebp, videoToWebp, writeExifWebp, writeExifImg, writeExifVid } = require('../stk')
const { getContentType, decodeJid, toZapo, quoteRef, ctxInfo, mediaInput } = require('../func')

const notSupported = (name, why) => () => {
    throw new Error(`${name}: not supported on zapo engine${why ? ` — ${why}` : ''}`)
}

function mediaSource(message) {
    let src = message?.message ? message.message : message
    for (let i = 0; i < 4 && src; i++) {
        const inner = src.viewOnceMessage?.message || src.viewOnceMessageV2?.message
            || src.viewOnceMessageV2Extension?.message || src.ephemeralMessage?.message || src.audioStickerMessage?.message
        if (!inner) break
        src = inner
    }
    if (src && (src.mediaKey || src.directPath) && src.mimetype) {
        const kind = src.mimetype.split('/')[0]
        const key = { image: 'imageMessage', video: 'videoMessage', audio: 'audioMessage' }[kind] || 'documentMessage'
        return { [key]: src }
    }
    return src
}

function reviveBytes(src) {
    if (!src || typeof src !== 'object') return src
    const inner = Object.values(src).find(v => v && typeof v === 'object' && (v.mediaKey || v.directPath))
    if (!inner) return src
    for (const k of ['mediaKey', 'fileSha256', 'fileEncSha256']) {
        const v = inner[k]
        if (!v || v instanceof Uint8Array) continue
        if (typeof v === 'string') inner[k] = Buffer.from(v, 'base64')
        else if (typeof v === 'object') inner[k] = Uint8Array.from(Object.values(v))
    }
    for (const k of ['fileLength', 'mediaKeyTimestamp', 'seconds']) {
        const v = inner[k]
        if (v == null || typeof v === 'number') continue
        if (typeof v === 'string' && /^\d+$/.test(v)) inner[k] = Number(v)
        else if (typeof v === 'object' && typeof v.low === 'number')
            inner[k] = (v.low >>> 0) + (v.high || 0) * 4294967296
        else delete inner[k]
    }
    return src
}

function hasMedia(src) {
    const inner = src && Object.values(src).find(v => v && typeof v === 'object')
    return !!(inner?.mediaKey && inner?.directPath)
}

async function resolveMedia(c) {
    if (!c || typeof c !== 'object') return c
    if (typeof c.media === 'string' && !/^https?:\/\//.test(c.media)) {
                if (fs.existsSync(c.media)) c = { ...c, media: fs.readFileSync(c.media) }
    }
    if (typeof c.media === 'string' && /^https?:\/\//.test(c.media)) {
        let res = await fetch(c.media)
        for (let i = 0; i < 2 && !res.ok && res.status >= 500; i++) {
            await new Promise(r => setTimeout(r, 3000))
            res = await fetch(c.media)
        }
        if (!res.ok) throw new Error(`media fetch failed ${res.status}: ${c.media}`)
        const ct = (res.headers.get('content-type') || '').split(';')[0]
        const fallback = { image: 'image/jpeg', video: 'video/mp4', audio: 'audio/mpeg', sticker: 'image/webp', document: 'application/octet-stream' }
        c = { ...c, media: Buffer.from(await res.arrayBuffer()), mimetype: c.mimetype || (ct.includes('/') ? ct : fallback[c.type]) }
    }
    if (Buffer.isBuffer(c.media) && !c.mimetype) {
        const fallback = { image: 'image/jpeg', video: 'video/mp4', audio: 'audio/mpeg', sticker: 'image/webp' }
        if (fallback[c.type]) c = { ...c, mimetype: fallback[c.type] }
    }
    if (typeof c.jpegThumbnail === 'string') {
        try {
            const res = await fetch(c.jpegThumbnail)
            c = { ...c, jpegThumbnail: res.ok ? Buffer.from(await res.arrayBuffer()) : undefined }
        } catch (e) { c = { ...c, jpegThumbnail: undefined } }
    }
    return c
}

function webpInfo(buf) {
    const out = {}
    if (!Buffer.isBuffer(buf) || buf.length < 30 || buf.toString('ascii', 12, 16) !== 'VP8X') return out
    out.width = buf.readUIntLE(24, 3) + 1
    out.height = buf.readUIntLE(27, 3) + 1
    let off = 30
    while (off + 8 <= buf.length) {
        const size = buf.readUInt32LE(off + 4)
        const next = off + 8 + size + (size % 2)
        if (buf.toString('ascii', off, off + 4) === 'ANMF') {
            out.firstFrameLength = next
            break
        }
        if (next <= off) break
        off = next
    }
    return out
}

const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined))


function groupMeta(meta) {
    if (!meta) return meta
    const participants = (meta.participants || []).map((p) => ({
        id: p.lid || p.jid,
        jid: p.phoneNumber || (p.jid?.endsWith('@s.whatsapp.net') ? p.jid : undefined),
        lid: p.lid || (p.jid?.endsWith('@lid') ? p.jid : undefined),
        phoneNumber: p.phoneNumber,
        admin: p.isSuperAdmin ? 'superadmin' : p.isAdmin ? 'admin' : null,
        isAdmin: !!p.isAdmin,
        isSuperAdmin: !!p.isSuperAdmin,
        displayName: p.displayName,
    }))
    return {
        ...meta,
        id: meta.jid,
        subject: meta.subject,
        desc: meta.desc,
        owner: meta.ownerPhoneNumber || meta.owner,
        participants,
        size: meta.size ?? participants.length,
        joinApprovalMode: !!meta.membershipApprovalEnabled,
        membershipApprovalMode: !!meta.membershipApprovalEnabled,
    }
}


class sockE {
    constructor(client) {
        this.client = client
        // wrap native message.send so direct native sends (e.g. m.client.client.message.send)
        // are also persisted to the store, like compat sends are
        if (this.client?.message?.send) {
            const nativeSend = this.client.message.send.bind(this.client.message)
            this.client.message.send = async (to, content, options = {}) => {
                const res = await nativeSend(to, content, options)
                try {
                    if (res?.id) global.store?.writeMessage?.({
                        key: { remoteJid: to, fromMe: true, id: res.id },
                        message: typeof content === 'object' && content !== null ? content : { conversation: String(content) },
                        messageTimestamp: Math.floor(Date.now() / 1000),
                    })
                } catch (e) { console.error('native outgoing store:', e?.message) }
                return res
            }
        }
        this._connected = false
    }

    get user() {
        const creds = this.client.getCredentials?.()
        const id = creds?.meJid || this._meJid || ''
        return { id, lid: creds?.meLid, name: creds?.meDisplayName || creds?.pushName }
    }
    set user(v) { this._meJid = v?.id }

    get authState() {
        return { creds: { me: { id: this.user.id } } }
    }

    decodeJid(jid) { return decodeJid(jid) }

    async sendMessage(jid, content, opts = {}) {
        if (process.env.CMD_LOG) {
            const t = content?.text || content?.caption || (content?.image ? '[image]' : content?.video ? '[video]' : content?.audio ? '[audio]' : content?.sticker ? '[sticker]' : content?.document ? '[doc]' : content?.react ? '[react]' : '[other]')
            console.log(`[cmd-out] ${jid} : ${String(t).slice(0, 200)}`)
        }
        if (content?.sticker && content?.sound) return this.soundStk(jid, content, opts)
        const { content: raw, options } = toZapo(content, opts)
        const c = await resolveMedia(raw)
        let target = jid
        let sendContent = c
        if (jid === 'status@broadcast' && opts.statusJidList?.[0] && content.react) {
            const res = await this.client.status.send({
                to: opts.statusJidList[0],
                content: {
                    type: 'reaction',
                    emoji: content.react.text || '',
                    target: {
                        remoteJid: 'status@broadcast',
                        id: content.react.key.id,
                        fromMe: !!content.react.key.fromMe,
                        participant: opts.statusJidList[0],
                    },
                },
                recipients: [opts.statusJidList[0]],
            })
            return {
                key: { remoteJid: jid, fromMe: true, id: res.id },
                message: c,
                messageTimestamp: Math.floor(Date.now() / 1000),
            }
        }
        let res
        try {
            res = await this.client.message.send(target, sendContent, options)
        } catch (e) {
            if (c?.type === 'revoke' && String(e.message).includes('479')) {
                if (process.env.CMD_LOG) console.log('[delete] 479 nack, ignoring')
                return { key: { remoteJid: jid, fromMe: true, id: c.target?.id }, message: c }
            }
            throw e
        }
        const out = {
            key: { remoteJid: jid, fromMe: true, id: res.id },
            message: typeof c === 'object' ? c : { conversation: c },
            messageTimestamp: Math.floor(Date.now() / 1000),
        }
        try { global.store?.writeMessage?.(out) } catch (e) { console.error('outgoing store:', e?.message) }
        return out
    }

    async soundStk(jid, content, opts = {}) {
        const sticker = await resolveMedia({ type: 'sticker', media: mediaInput(content.sticker) })
        let sound = Buffer.isBuffer(content.sound) ? { buffer: content.sound } : content.sound
        if (!sound.normalized) { try { sound = await require('./stk').videoAudio(sound.buffer) || sound } catch {} }
        const info = webpInfo(sticker.media)
        const [stk, aud] = await Promise.all([
            this.client.message.upload(sticker.media, {
                type: 'sticker',
                mimetype: 'image/webp',
                firstFrameLength: info.firstFrameLength,
            }),
            this.client.message.upload(sound.buffer, {
                type: 'audio',
                mimetype: 'audio/ogg; codecs=opus',
            }),
        ])
        const proto = {
            audioStickerMessage: {
                message: {
                    stickerMessage: clean({
                        url: stk.url,
                        directPath: stk.directPath,
                        mediaKey: stk.mediaKey,
                        fileSha256: stk.fileSha256,
                        fileEncSha256: stk.fileEncSha256,
                        fileLength: stk.fileLength,
                        mediaKeyTimestamp: stk.mediaKeyTimestamp,
                        mimetype: 'image/webp',
                        width: info.width,
                        height: info.height,
                        isAnimated: !!info.firstFrameLength,
                        firstFrameLength: stk.firstFrameLength ?? info.firstFrameLength,
                        firstFrameSidecar: stk.firstFrameSidecar,
                        stickerSentTs: Date.now(),
                        premium: 0,
                        emojis: '🔊',
                        audioMessage: clean({
                            url: aud.url,
                            directPath: aud.directPath,
                            mediaKey: aud.mediaKey,
                            fileSha256: aud.fileSha256,
                            fileEncSha256: aud.fileEncSha256,
                            fileLength: aud.fileLength,
                            mediaKeyTimestamp: aud.mediaKeyTimestamp,
                            mimetype: 'audio/ogg; codecs=opus',
                            seconds: sound.seconds,
                            ptt: false,
                            streamingSidecar: aud.streamingSidecar,
                        }),
                    }),
                },
            },
            messageContextInfo: { messageSecret: require('crypto').randomBytes(32) },
        }
        const options = {}
        const quote = quoteRef(opts.quoted)
        if (quote) options.quote = quote
        const mentions = content.mentions || opts.mentions
        if (mentions?.length) options.mentions = mentions
        if (content.ephemeralExpiration != null) options.expirationSeconds = content.ephemeralExpiration
        else if (opts.ephemeralExpiration != null) options.expirationSeconds = opts.ephemeralExpiration
        const contextInfo = ctxInfo(content.contextInfo)
        if (contextInfo) options.contextInfo = contextInfo
        const res = await this.client.message.send(jid, proto, options)
        return {
            key: { remoteJid: jid, fromMe: true, id: res.id },
            message: proto,
            messageTimestamp: Math.floor(Date.now() / 1000),
        }
    }

    async relayMessage(jid, message, opts = {}) {
        const options = {}
        if (opts.messageId) options.id = opts.messageId
        const nodes = [...(opts.additionalNodes || opts.customNodes || [])]
        if (message?.groupStatusMessageV2 && !nodes.some(n => n.attrs?.is_group_status)) {
            nodes.push({ tag: 'meta', attrs: { is_group_status: 'true' } })
        }
        if (nodes.length) options.customNodes = nodes
        const res = await this.client.message.send(jid, message, options)
        return res.id
    }

    async sendAlbum(jid, urls, quoted) {
        const crypto = require('crypto')
        const parentId = '3EB0' + crypto.randomBytes(8).toString('hex').toUpperCase()
        await this.relayMessage(jid, {
            albumMessage: { expectedImageCount: urls.length, expectedVideoCount: 0 },
            messageContextInfo: { messageSecret: crypto.randomBytes(32) },
        }, { messageId: parentId })
        for (let i = 0; i < urls.length; i++) {
            const buf = await getBuffer(urls[i])
            const up = await this.waUploadToServer(buf, { mediaType: 'image', mimetype: 'image/jpeg' })
            await this.relayMessage(jid, {
                imageMessage: {
                    url: up.url,
                    directPath: up.directPath,
                    mediaKey: up.mediaKey,
                    fileSha256: up.fileSha256,
                    fileEncSha256: up.fileEncSha256,
                    fileLength: up.fileLength,
                    mediaKeyTimestamp: up.mediaKeyTimestamp,
                    mimetype: 'image/jpeg',
                },
                messageContextInfo: {
                    messageSecret: crypto.randomBytes(32),
                    messageAssociation: {
                        associationType: 1,
                        parentMessageKey: { remoteJid: jid, fromMe: true, id: parentId },
                        messageIndex: i,
                    },
                },
            })
        }
        return parentId
    }

    async readMessages(keys) {
        for (const key of keys || []) {
            await this.client.message.sendReceipt(key.remoteJid, [key.id], {
                type: 'read',
                participant: key.participantAlt || key.participant,
            }).catch(() => {})
        }
    }

    async downloadMediaMessage(message) {
        let src = reviveBytes(mediaSource(message))
        if (!hasMedia(src)) {
            const id = message?.id || message?.key?.id
            const chat = message?.chat || message?.key?.remoteJid
            const store = global.store
            if (id && store?.loadMessage) {
                const orig = chat ? await store.loadMessage(chat, id).catch(() => null) : null
                    || await store.findMsg?.(id).catch(() => null)
                if (process.env.CMD_LOG) console.log('[dl-debug] store lookup', chat, id, 'found:', !!orig, orig ? Object.keys(orig.message || orig) : '')
                if (orig) src = reviveBytes(mediaSource(orig))
            }
        }
        if (process.env.CMD_LOG) console.log('[dl-debug] hasMedia:', hasMedia(src), 'keys:', src ? Object.keys(src) : src)
        const bytes = await this.client.message.downloadBytes(src)
        return Buffer.from(bytes)
    }

    async sendPresenceUpdate(type, jid) {
        if (type === 'available' || type === 'unavailable') {
            return this.client.presence.send(type)
        }
        const state = type === 'composing' || type === 'typing' ? 'composing' : type === 'recording' ? 'recording' : 'paused'
        return this.client.presence.sendChatstate(jid, { state })
    }

    async groupMetadata(jid) {
        const meta = await this.client.group.queryGroupMetadata(jid)
        return groupMeta(meta)
    }

    async groupParticipantsUpdate(jid, participants, action) {
        const g = this.client.group
        const fn = {
            add: g.addParticipants,
            remove: g.removeParticipants,
            promote: g.promoteParticipants,
            demote: g.demoteParticipants,
        }[action]
        if (!fn) throw new Error(`groupParticipantsUpdate: unknown action ${action}`)
        participants = (participants || []).filter(p => typeof p === 'string' && p.includes('@'))
        if (!participants.length) throw new Error('groupParticipantsUpdate: no valid participant jid')
        let resolved = participants
        try {
            const meta = await this.groupMetadata(jid)
            resolved = participants.map(p => {
                const digits = String(p).split('@')[0].replace(/\D/g, '')
                const hit = meta.participants.find(x =>
                    [x.id, x.jid, x.lid, x.phoneNumber].filter(Boolean)
                        .some(v => String(v).split('@')[0].replace(/\D/g, '') === digits))
                return hit ? (hit.jid || hit.phoneNumber || hit.id) : p
            })
        } catch (e) {}
        if (process.env.CMD_LOG) console.log('[participants]', action, participants, '->', resolved)
        const results = await fn.call(g, jid, resolved)
        return (results || []).map((r) => ({
            status: String(r.code ?? (r.status === 'ok' ? 200 : 500)),
            jid: r.jid,
            phoneNumber: r.phoneNumber,
            content: r.raw,
        }))
    }

    async groupRequestParticipantsList(jid) {
        const reqs = await this.client.group.queryMembershipApprovalRequests(jid)
        return (reqs || []).map(r => ({
            phone_number: r.requestorPhone
                ? (String(r.requestorPhone).includes('@') ? r.requestorPhone : r.requestorPhone + '@s.whatsapp.net')
                : r.jid,
            jid: r.jid,
            request_time: r.requestTime,
        }))
    }

    async groupRequestParticipantsUpdate(jid, participants, action) {
        const reqs = await this.client.group.queryMembershipApprovalRequests(jid)
        const byDigits = new Map((reqs || []).map(r => [
            String(r.requestorPhone || r.jid).split('@')[0].replace(/\D/g, ''), r.jid]))
        const jids = participants.map(p =>
            byDigits.get(String(p).split('@')[0].replace(/\D/g, '')) || p)
        if (action === 'approve') return this.client.group.approveMembershipRequests(jid, jids)
        if (action === 'reject') return this.client.group.rejectMembershipRequests(jid, jids)
        throw new Error(`groupRequestParticipantsUpdate: unknown action ${action}`)
    }

    async groupSettingUpdate(jid, setting) {
        const map = {
            announcement: ['announcement', true],
            not_announcement: ['announcement', false],
            locked: ['restrict', true],
            unlocked: ['restrict', false],
        }
        const m = map[setting]
        if (!m) throw new Error(`groupSettingUpdate: unknown setting ${setting}`)
        return this.client.group.setSetting(jid, m[0], m[1])
    }

    async groupCreate(subject, participants) {
        const meta = await this.client.group.createGroup(subject, participants)
        return groupMeta(meta)
    }

    async groupLeave(jid) { return this.client.group.leaveGroup([jid]) }
    async groupInviteCode(jid) { return this.client.group.queryInviteCode(jid) }
    async groupRevokeInvite(jid) {
        const r = await this.client.group.revokeInvite(jid)
        return r?.code ?? r
    }
    async groupAcceptInvite(code) {
        const r = await this.client.group.joinGroupViaLink(code)
        return r?.groupJid ?? r
    }
    async groupGetInviteInfo(code) {
        const info = await this.client.group.queryGroupInviteInfo(code)
        return groupMeta(info)
    }
    async groupUpdateSubject(jid, subject) { return this.client.group.setSubject(jid, subject) }
    async groupUpdateDescription(jid, desc) { return this.client.group.setDescription(jid, desc ?? null) }

    async profilePictureUrl(jid, type) {
        const r = await this.client.profile.getProfilePicture(jid, type === 'preview' ? 'preview' : 'image')
        return r?.url || r?.directPath || null
    }
    async updateProfilePicture(jid, content) {
        let bytes = Buffer.isBuffer(content) ? content : content?.url ? null : content
        if (!bytes) throw new Error('updateProfilePicture: pass image bytes (url fetch not wired yet)')
        try {
            const sharp = require('sharp')
            bytes = await sharp(bytes).resize(640, 640, { fit: 'cover' }).jpeg({ quality: 90 }).toBuffer()
        } catch {}
        return this.client.profile.setProfilePicture(bytes, jid === this.user.id ? undefined : jid)
    }

    async createCallLink(type, opts = {}) {
        const startTime = opts.startTime || Math.floor((Date.now() + 3600000) / 1000)
        const node = {
            tag: 'iq',
            attrs: { to: 's.whatsapp.net', type: 'set', xmlns: 'w:call' },
            content: [{
                tag: 'link',
                attrs: { 'link-type': type === 'video' ? 'video' : 'audio' },
                content: [{ tag: 'event', attrs: { 'start-time': String(startTime) } }],
            }],
        }
        let res
        try {
            res = await this.client.lowlevel.query(node, 15000, { useSystemId: true })
        } catch (e) {
            if (process.env.CMD_LOG) console.log('[call-link] system-id failed:', e.message)
            res = await this.client.lowlevel.query(node, 15000)
        }
        if (process.env.CMD_LOG) console.log('[call-link] res:', JSON.stringify(res).slice(0, 400))
        const link = (res.content || []).find(n => n.tag === 'link')
        const token = link?.attrs?.token
        if (!token) throw new Error('createCallLink: no token in response')
        return token
    }
    async removeProfilePicture(jid) {
        return this.client.profile.deleteProfilePicture(jid === this.user.id ? undefined : jid)
    }
    async updateProfileStatus(status) { return this.client.profile.setStatus(status) }
    async updateProfileName(name) { return this.client.profile.setPushName(name) }

    async updateBlockStatus(jid, action) {
        return action === 'block'
            ? this.client.privacy.blockUser(jid)
            : this.client.privacy.unblockUser(jid)
    }
    async fetchBlocklist() {
        const r = await this.client.privacy.getBlocklist()
        return r?.jids || r?.entries?.map((e) => e.jid) || []
    }

    async _privacy(setting, value) { return this.client.privacy.setPrivacySetting(setting, value) }
    updateLastSeenPrivacy(v) { return this._privacy('lastSeen', v) }
    updateOnlinePrivacy(v) { return this._privacy('online', v) }
    updateProfilePicturePrivacy(v) { return this._privacy('profilePicture', v) }
    updateStatusPrivacy(v) { return this._privacy('about', v) }
    updateReadReceiptsPrivacy(v) { return this._privacy('readReceipts', v) }
    updateGroupsAddPrivacy(v) { return this._privacy('groupAdd', v) }

    async chatModify(mod, jid) {
        const chat = this.client.chat
        if (mod.archive != null) return chat.setChatArchive(jid, !!mod.archive)
        if (mod.pin != null) return chat.setChatPin(jid, !!mod.pin)
        if (mod.mute != null) return chat.setChatMute(jid, !!mod.mute)
        if (mod.markRead != null) return chat.setChatRead(jid, !!mod.markRead)
        if (mod.clear) return chat.clearChat(jid)
        if (mod.delete) return chat.deleteChat(jid)
        throw new Error(`chatModify: unsupported modification [${Object.keys(mod || {}).join(', ')}]`)
    }

    get ws() {
        const self = this
        return {
            socket: { get _readyState() { return self._connected ? 1 : 3 } },
            close: async () => { await self.client.disconnect() },
        }
    }
    async logout() { return this.client.logout() }
    async end() { return this.client.disconnect() }

    rejectCall = notSupported('rejectCall', 'zapo core only reports calls; see @zapo-js/voip')
    query = notSupported('query', 'raw Baileys binary-node query; use client.lowlevel in new code')
    async onWhatsApp(...jids) {
        const list = jids.flat().map(j => j.includes('@') ? j : `${j.replace(/\D/g, '')}@s.whatsapp.net`)
        const profiles = await this.client.profile.getProfiles(list).catch(() => [])
        return (profiles || []).filter(p => p?.jid).map(p => ({ exists: true, jid: p.jid }))
    }
    updateMediaMessage = notSupported('updateMediaMessage', 'use client.message.requestMediaReupload')
    waUploadToServer = async (bytes, opts = {}) => {
        return this.client.message.upload(bytes, {
            type: opts.mediaType || 'image',
            mimetype: opts.mimetype,
        })
    }

    platform() {
        return getPlatformInfo().platform
    }

    platformInfo() {
        return getPlatformInfo()
    }

    async sendMedia(jid, path_, fileName = '', caption = '', quoted = '', options = {}) {
        let types = await this.getFile(path_, true)
        let { mime, data, filename } = types
        let type = ''
        let mimetype = mime
        let pathFile = filename
        if (options.asDocument) type = 'document'
        if (options.asSticker || /webp/.test(mime)) {
            let media = { mimetype: mime, data }
            pathFile = await writeExifWebp(media, {
                packname: options.packname || 'kord',
                author: options.author || 'm3264',
                categories: options.categories || []
            })
            fs.unlinkSync(filename)
            type = 'sticker'
            mimetype = 'image/webp'
        } else if (/image/.test(mime)) type = 'image'
        else if (/video/.test(mime)) type = 'video'
        else if (/audio/.test(mime)) type = 'audio'
        else type = 'document'

        await this.sendMessage(jid, {
            [type]: { url: pathFile },
            caption,
            mimetype,
            fileName,
        }, { quoted })
        return fs.unlinkSync(pathFile)
    }

    async dlandsave(message, filename, attachExtension = true) {
        let fName = filename || await rand()
        const buffer = await this.downloadMediaMessage(message)
        const type = await FileType.fromBuffer(buffer)
        const trueFileName = attachExtension && type ? `${fName}.${type.ext}` : fName
        const bin = path.join(__dirname, '..', 'bin')
        fs.mkdirSync(bin, { recursive: true })
        const filePath = path.join(bin, trueFileName)
        fs.writeFileSync(filePath, buffer)
        return filePath
    }


    async copyNForward(jid, message, forceForward = false, options = {}) {
        let msg = message.message || message
        if (options.readViewOnce) {
            const inner = msg.ephemeralMessage?.message || msg
            const vo = inner.viewOnceMessage?.message || inner.viewOnceMessageV2?.message
            if (vo) {
                msg = { ...vo }
                const t = Object.keys(msg)[0]
                if (msg[t]) delete msg[t].viewOnce
            }
        }
        return this.sendMessage(jid, { forward: { message: msg } }, options)
    }

    async save(m) {
        const type = getContentType(m.message)
        const mime = m.message[type].mimetype
        const buffer = await this.downloadMediaMessage(m)
        return { buff: buffer, type: type.replace('Message', ''), mime }
    }

    async sendFileUrl(jid, url, caption, quoted, options = {}) {
        let mime = ''
        let filename = ''
        try {
            const res = await axios.head(url)
            mime = res.headers['content-type']?.split(';')[0]?.trim() || ''
            const disposition = res.headers['content-disposition'] || ''
            const match = disposition.match(/filename="?([^"]+)"?/)
            filename = match ? match[1] : url.split('/').pop().split('?')[0] || 'file'
        } catch (e) {
            throw new Error(`Failed to fetch URL headers: ${e.message}`)
        }

        const [mimeType, mimeSubtype] = mime.split('/')
        const msgOptions = { quoted, ...options }

        if (mimeSubtype === 'gif') {
            return this.sendMessage(jid, { video: await getBuffer(url), caption, gifPlayback: true }, msgOptions)
        }
        if (mimeType === 'image') {
            return this.sendMessage(jid, { image: await getBuffer(url), caption, mimetype: mime }, msgOptions)
        }
        if (mimeType === 'video') {
            return this.sendMessage(jid, { video: await getBuffer(url), caption, mimetype: 'video/mp4' }, msgOptions)
        }
        if (mimeType === 'audio') {
            return this.sendMessage(jid, { audio: await getBuffer(url), mimetype: 'audio/mpeg', ptt: false }, msgOptions)
        }
        return this.sendMessage(jid, { document: await getBuffer(url), mimetype: mime, caption, fileName: filename }, msgOptions)
    }

    async cMod(jid, copy, text = '', sender, options = {}) {
        throw new Error('cMod not ported yet')
    }

    async sendImageAsSticker(jid, buff, options = {}) {
        let buffer
        if (options && (options.packname || options.author)) {
            buffer = await writeExifImg(buff, options)
        } else {
            buffer = await imageToWebp(buff)
        }
        await this.sendMessage(jid, { sticker: { url: buffer } }, options)
    }

    async sendVideoAsSticker(jid, buff, options = {}) {
        let buffer
        if (options && (options.packname || options.author)) {
            buffer = await writeExifVid(buff, options)
        } else {
            buffer = await videoToWebp(buff)
        }
        await this.sendMessage(jid, { sticker: { url: buffer } }, options)
    }

    async getFile(PATH, save) {
        let filename
        let data = Buffer.isBuffer(PATH) ? PATH : /^data:.*?\/.*?base64,/i.test(PATH) ? Buffer.from(PATH.split`,`[1], "base64") : /^https?:\/\//.test(PATH) ? await getBuffer(PATH) : fs.existsSync(PATH) ? ((filename = PATH), fs.readFileSync(PATH)) : typeof PATH === "string" ? PATH : Buffer.alloc(0)
        let type = (await FileType.fromBuffer(data)) || {
            mime: "application/octet-stream",
            ext: ".bin",
        }
        filename = path.join(__dirname, "../store/" + new Date() * 1 + "." + type.ext)
        if (data && save) fs.writeFileSync(filename, data)
        return {
            filename,
            size: await Buffer.byteLength(data),
            ...type,
            data,
        }
    }

    async appenTextMessage(jid, text, chatUpdate, key, voter) {
        throw new Error('appenTextMessage not needed on zapo, see handler/poll.js')
    }

    async sendPayment(jid, text = '', from, amount, currency, options) {
        throw new Error('sendPayment not ported yet, needs live test with raw proto send')
    }

    async sendFile(jid, PATH, fileName, quoted = {}, options = {}) {
        let types = await this.getFile(PATH, true)
        let { filename, mime, data } = types
        let type = ''
        let mimetype = mime
        let pathFile = filename
        if (options.asDocument) type = 'document'
        if (options.asSticker || /webp/.test(mime)) {
            let media = { mimetype: mime, data }
            pathFile = await writeExifWebp(media, { packname: "kord", author: "m3264", categories: options.categories ? options.categories : [] })
            fs.unlinkSync(filename)
            type = 'sticker'
            mimetype = 'image/webp'
        } else if (/image/.test(mime)) type = 'image'
        else if (/video/.test(mime)) type = 'video'
        else if (/audio/.test(mime)) type = 'audio'
        else type = 'document'
        await this.sendMessage(jid, {
            [type]: { url: pathFile },
            mimetype,
            fileName,
        }, { quoted })
        return fs.unlinkSync(pathFile)
    }
}

module.exports = sockE
