if (!global.WebSocket) global.WebSocket = require('ws')
const _cerr = console.error.bind(console)
console.error = (...a) => { if (!String(a[0]?.message || a[0] || '').includes('sender key')) _cerr(...a) }
const _clog = console.log.bind(console)
console.log = (...a) => { if (!String(a[0]?.message || a[0] || '').includes('sender key')) _clog(...a) }
const axios = require('axios')
const path = require('path')
const fs = require('fs')
const chalk = require('chalk')
const pm2 = require('pm2')
const { exec } = require('child_process')
const { toBoolean, prefix, cache, dlPngs, restoreMuteTimers, formatTime } = require('./func')
const config = () => require('../config')
const { commands, init } = require('./plugin')
const { initializeStore } = require('./db')
const msgHandler = require('./handler/msg')
const pollHandler = require('./handler/poll')
const groupHandler = require('./handler/group')
const handleEdit = require('./handler/edit')
const sockE = require('./handler/sock')
const { antidelete } = require('./handler/del')
const { antivv } = require('./handler/vv')
const { startStatus, stopStatus } = require('./handler/bstatus')
const { checkNdUpdate } = require('./upd')
const { getData, storeData } = require('./db')
require('./db/db')
const { linkPreview } = require('./tools')

function rawMsg(ev) {
    const k = ev.key || {}
    return {
        key: {
            remoteJid: k.remoteJid,
            remoteJidAlt: k.remoteJidAlt,
            id: k.id,
            fromMe: !!k.fromMe,
            participant: k.participant,
            participantAlt: k.participantAlt,
        },
        message: ev.message,
        messageTimestamp: ev.timestampSeconds,
        pushName: ev.pushName,
    }
}

function closeAction(ev) {
    if (!ev || ev.status !== 'close') return 'none'
    if (ev.isLogout) return 'stop'
    if (String(ev.reason || '').includes('replaced')) return 'stop'
    if (ev.reason === 'client_disconnected') return 'none'
    return 'reconnect'
}

function groupEv(ev) {
    const action = { add: 'add', remove: 'remove', promote: 'promote', demote: 'demote' }[ev.action]
    if (!action) return null
    return {
        id: ev.groupJid || ev.chatJid,
        author: ev.authorJid,
        participants: (ev.participants || []).map(p => p.jid || p),
        action,
    }
}


let applied = false

function payloadModule() {
    const main = require.resolve('zapo-js')
    return require(path.join(path.dirname(main), 'transport/noise/WaClientPayload.js'))
}

function androidLoginPayload(bytes) {
    const { proto } = require('zapo-js')
    const payload = proto.ClientPayload.decode(bytes)
    if (payload.userAgent) {
        payload.userAgent.platform = proto.ClientPayload.UserAgent.Platform.ANDROID
    }
    payload.webInfo = null
    return proto.ClientPayload.encode(payload).finish()
}

function androidId() {
    if (applied) return true
    if (String(process.env.WA_IDENTITY || '').toLowerCase() === 'web') return false
    const mod = payloadModule()
    const orig = mod.buildLoginPayload
    mod.buildLoginPayload = (config) => androidLoginPayload(orig(config))
    applied = true
    return true
}


function wsProxy() {
    const url = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.ALL_PROXY || process.env.all_proxy
    if (!url) return undefined
    const { HttpsProxyAgent } = require('https-proxy-agent')
    return { ws: new HttpsProxyAgent(url) }
}

function ramLog(tag) {
    if ((process.env.RAM_LOG || 'on') === 'off') return
    const m = process.memoryUsage()
    const mb = (n) => (n / 1048576).toFixed(1)
    if (process.env.RAM_LOG) console.log(`[ram] ${tag} rss=${mb(m.rss)}MB heap=${mb(m.heapUsed)}/${mb(m.heapTotal)}MB`)
}


function bufferJsonReviver() {
    return require('wa-store-migrate').bufferJsonReviver
}

function readSession(dir) {
    const reviver = bufferJsonReviver()
    const credsPath = path.join(dir, 'creds.json')
    if (!fs.existsSync(credsPath)) {
        throw new Error(`readSession: no creds.json in ${dir}`)
    }
    const creds = JSON.parse(fs.readFileSync(credsPath, 'utf-8'), reviver)
    const keys = {}
    for (const f of fs.readdirSync(dir)) {
        if (f === 'creds.json' || !f.endsWith('.json')) continue
        const m = /^([a-z-]+)-(.+)\.json$/i.exec(f)
        if (!m) continue
        const id = m[2].replace(/__/g, '/').replace(/-/g, ':')
        const value = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf-8'), reviver)
        ;(keys[m[1]] ??= {})[id] = value
    }
    return { creds, keys }
}

function hasSession(dir) {
    return fs.existsSync(path.join(dir, 'creds.json'))
}

function zapoStore(sqlitePath) {
    const { createStore } = require('zapo-js')
    const { createSqliteStore } = require('@zapo-js/store-sqlite')
    fs.mkdirSync(path.dirname(path.resolve(sqlitePath)), { recursive: true })
    return createStore({
        backends: { sqlite: createSqliteStore({ path: sqlitePath }) },
        providers: {
            auth: 'sqlite',
            signal: 'sqlite',
            preKey: 'sqlite',
            session: 'sqlite',
            identity: 'sqlite',
            senderKey: 'sqlite',
            appState: 'sqlite',
            privacyToken: 'sqlite',
            messages: 'sqlite',
            threads: 'sqlite',
            contacts: 'sqlite',
        },
    })
}

async function writeSnap(store, sessionId, data) {
    const s = store.session(sessionId)
    if (data.credentials) await s.auth.save(data.credentials)
    for (const k of data.preKeys ?? []) await s.preKey.putPreKey(k)
    if (data.identities?.length) {
        await s.identity.setRemoteIdentities(
            data.identities.map((i) => ({ address: i.address, identityKey: i.identityKey }))
        )
    }
    if (data.sessions?.length) {
        await s.session.setSessionsBatch(
            data.sessions.map((x) => ({ address: x.address, session: x.record }))
        )
    }
    for (const sk of data.senderKeys ?? []) {
        await s.senderKey.upsertSenderKey(sk.record)
    }
}

async function convertSession({ sessionDir, sqlitePath, sessionId = 'default', store, migrateFn }) {
    const snapshot = readSession(sessionDir)
    const migrate = migrateFn || require('wa-store-migrate').migrate
    const { data, losses } = migrate({ from: 'baileys', to: 'zapo', data: snapshot })
    const st = store || zapoStore(sqlitePath)
    await writeSnap(st, sessionId, data)
    return { losses: losses || [], meJid: data.credentials?.meJid || null, store: st }
}

function writeDb(db, sqlitePath) {
    let buf = Buffer.isBuffer(db) ? db : Buffer.from(db, 'base64')
    if (buf[0] === 0x1f && buf[1] === 0x8b) buf = require('zlib').gunzipSync(buf)
    if (buf.subarray(0, 15).toString() !== 'SQLite format 3')
        throw new Error('zapo session db is not sqlite')
    fs.mkdirSync(path.dirname(path.resolve(sqlitePath)), { recursive: true })
    for (const f of [sqlitePath + '-wal', sqlitePath + '-shm']) {
        if (fs.existsSync(f)) fs.unlinkSync(f)
    }
    fs.writeFileSync(sqlitePath, buf)
    return buf.length
}



const owner = config().OWNER_NUMBER
const ownerJid = `${owner}@s.whatsapp.net`
const mode = (config().WORKTYPE && config().WORKTYPE.toLowerCase().trim()) == 'public' ? 'public' : 'private'
var sessiondir = config().AUTH_DIR ? path.resolve(config().AUTH_DIR) : path.join(__dirname, 'session')
var zapoDb = config().ZAPO_DB ? path.resolve(config().ZAPO_DB) : path.join(__dirname, 'session', 'zapo.sqlite')

let keepAliveInt = null
let ramInt = null
let lastRamCmd = 0
const bootTime = Math.floor(Date.now() / 1000)
let msgId = null
let sock = null
let client = null
let isReconnecting = false
let isInitialConnect = true
let exRst = 0
let rejRst = 0
let credsRst = 0

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function logError(e, t = 'ERROR') {
    const now = new Date().toISOString()
    const data = `
[${now}] ${t}
Message: ${e.message || 'Unknown error'}
Stack Trace:
${e.stack || 'No stack trace'}

==============================
`
    fs.appendFileSync(path.join(__dirname, 'disconnect.log'), data)
}

function hasLocalCreds() {
    return hasSession(sessiondir)
}

function hasLocalSession() {
    return hasLocalCreds() || fs.existsSync(zapoDb)
}

if (!fs.existsSync(sessiondir)) {
    fs.mkdirSync(sessiondir, { recursive: true })
}

async function getCreds() {
    var ssid = config().SESSION_ID

    if (hasLocalSession() && !ssid) return false
    if (!ssid && !hasLocalSession()) {
        console.log("NO SESSION ID/CREDS.JSON FOUND, GET ONE: https://kordai.tech/session")
        exec("npx pm2 stop kord-v2", err => {
            if (err) process.exit(1)
        })
        return false
    }

    try {
        const storedSessionId = await getData('lastSessionId') || null
        if (storedSessionId === ssid && hasLocalSession()) {
            console.log(chalk.green("✓ Session ID unchanged, using local credentials"))
            credsRst = 0
            return false
        }

        console.log(chalk.yellow("Session ID changed or missing local creds, fetching from server..."))
        const aid = ssid.replace('kord_ai-', '')
        const key = config().KORD_API_KEY || "key"
        if (!key) console.log(chalk.yellow("KORD_API_KEY not set, creds fetch will probably fail"))
        const res = { data: await (await fetch(`https://kordai.tech/api/files/fetchv2/${aid}?apikey=${encodeURIComponent(key)}`)).json().catch(() => null) }

        if (res.data.status === 'success' && res.data.data?.zapo && res.data.data?.db) {
            const size = writeDb(res.data.data.db, zapoDb)
            await storeData('lastSessionId', ssid)
            console.log(chalk.green(`✓ Zapo session db fetched (${(size / 1024).toFixed(0)}KB)`))
            credsRst = 0
            return 'zapo-db'
        }

        if (res.data.status === 'success' && res.data.data?.files) {
            const files = res.data.data.files
            for (const fn in files) {
                fs.writeFileSync(path.join(sessiondir, path.basename(fn)), JSON.stringify(files[fn]))
            }
            await storeData('lastSessionId', ssid)
            console.log(chalk.green("✓ Credentials fetched and cached successfully"))
            credsRst = 0
            return true
        }

        console.log("INVALID SESSION ID, visit https://kordai.tech")
        credsRst++
        if (credsRst >= 3) {
            console.error(chalk.redBright(`Failed to fetch creds 3 times consecutively. Exiting...`))
            process.exit(1)
        }
        console.log(chalk.yellow(`Creds fetch failed (${credsRst}/3). Restarting socket...`))
        await reconnectSocket()
        return false
    } catch (e) {
        logError(e, 'CREDS_FETCH_ERROR')
        if (e.code === 'EAI_AGAIN') {
            console.log("DNS error, restarting...")
            await new Promise((resolve, reject) => {
                pm2.restart('kord-v2', (err, proc) => err ? reject(err) : resolve(proc))
            })
            return false
        }
        credsRst++
        if (credsRst >= 3) {
            console.error(chalk.redBright(`Failed to fetch creds 3 times consecutively. Exiting...`))
            process.exit(1)
        }
        console.log(chalk.yellow(`Creds fetch error (${credsRst}/3). Restarting socket...`))
        await reconnectSocket()
        return false
    }
}

function getMsg() {
    const v = require('../package.json').version
    const adStatus = config().ANTIDELETE
    let adDisplay = "✗"
    if (adStatus === 'p' || adStatus === 'on') adDisplay = "✓ (Owner)"
    else if (adStatus === 'g' || adStatus === 'chat') adDisplay = "✓ (Chat)"
    else if (adStatus === 'off' || !adStatus) adDisplay = "✗"
    else adDisplay = "✓ (Custom)"

    return `ᆫ *CONNECTED* ᄀ
々  *VERSION:* ${v}
々  *PREFIX:* ${config().PREFIX}
々  *COMMANDS:* ${commands.length.toString()}
々  *MODE:* ${mode}
々  *TIMEZONE:* ${config().TIMEZONE}
々  *STATUS VIEW*: ${toBoolean(config().STATUS_VIEW) ? "✓" : "✗"}
々  *LIKE STATUS*: ${toBoolean(config().LIKE_STATUS) ? "✓" : "✗"}
々  *SAVE STATUS*: ${toBoolean(config().SAVE_STATUS) ? "✓" : "✗"}
々  *ANTIDELETE*: ${adDisplay}
々  *ANTIEDIT*: ${toBoolean(config().ANTI_EDIT) ? "✓" : "✗"}
_running on zapo_

 *Support:* https://chat.whatsapp.com/Fv1z1pM6S9v7GRJSQWRB1W
 
 *Channel:* https://whatsapp.com/channel/0029VaghjWRHVvTh35lfZ817`
}

async function sendMsg(s) {
    const now = Date.now()
    const lmt = await getData('lastConnMsgTime') || 0
    if (now - lmt < 3000) return
    await storeData('lastConnMsgTime', now)
    try {
        const sent = await s.sendMessage(ownerJid, { text: getMsg() })
        msgId = sent.key
    } catch (e) {
        logError(e, 'MSG_ERROR')
        msgId = null
    }
}

function startKeepAlive(s) {
    stopInt()
    if (s?._connected && !toBoolean(config().ALWAYS_ONLINE)) {
        s.sendPresenceUpdate('unavailable').catch(() => {})
    }
    ramInt = setTimeout(() => ramLog('idle-1min'), 60 * 1000)
}

function stopInt() {
    if (keepAliveInt) clearInterval(keepAliveInt)
    if (ramInt) clearTimeout(ramInt)
    keepAliveInt = null
    ramInt = null
}

const reconnectSocket = async () => {
    if (isReconnecting) return
    isReconnecting = true
    isInitialConnect = false
    stopInt()
    msgId = null
    try {
        if (client) await client.disconnect()
    } catch (e) {}
    await sleep(3000)
    isReconnecting = false
    await startSock()
}

async function onOpen(st) {
    isReconnecting = false
    sock._connected = true
    console.log(chalk.greenBright("Connection established"))
    ramLog('connect')
    await startStatus()
    console.log(chalk.cyan("Installing Commands/Assets"))
    await dlPngs()
    await init()
    await restoreMuteTimers(sock)
    await storeData("botNum", sock.user.id.split(":")[0].split("@")[0])
    if (isInitialConnect && toBoolean(config().STARTUP_MSG)) {
        await sendMsg(sock)
        isInitialConnect = false
    }
    startKeepAlive(sock)
    console.log(chalk.magentaBright(`Successfully Deployed on ${sock.platform()}`))
}

const startSock = async () => {
    console.log(chalk.blue("Starting Kord.."))
    const { WaClient, ConsoleLogger } = require('zapo-js')

    await checkNdUpdate()
    await initializeStore()
    const freshCreds = await getCreds()
    const st = global.store

    let store
    if (hasLocalCreds() && freshCreds !== 'zapo-db' && (freshCreds || !fs.existsSync(zapoDb))) {
        if (freshCreds) {
            for (const f of [zapoDb, zapoDb + '-wal', zapoDb + '-shm']) {
                if (fs.existsSync(f)) fs.unlinkSync(f)
            }
        }
        console.log(chalk.yellow("Converting baileys session to zapo store..."))
        const out = await convertSession({ sessionDir: sessiondir, sqlitePath: zapoDb })
        store = out.store
        if (out.losses.length) console.log(chalk.yellow(`session convert losses: ${out.losses.length} (warn level, expected)`))
        console.log(chalk.green(`Session converted, me: ${out.meJid || 'unknown'}`))
    } else {
        store = zapoStore(zapoDb)
    }

    if (androidId()) console.log(chalk.cyan('identity: android login, ubuntu pairing'))

    let plugins = []

    client = new WaClient({
        store,
        plugins,
        sessionId: 'default',
        markOnlineOnConnect: toBoolean(config().ALWAYS_ONLINE),
        keepAliveIntervalMs: 30000,
        history: { enabled: false },
        linkPreview: { enabled: true, fetchTimeoutMs: 8000, fetcher: linkPreview() },
        proxy: wsProxy(),
        deviceBrowser: process.env.DEVICE_BROWSER || 'chrome',
        deviceOsDisplayName: process.env.DEVICE_OS || 'Ubuntu',
        ...(process.env.DEVICE_OS_VERSION ? { deviceOsVersion: process.env.DEVICE_OS_VERSION } : {}),
    }, new ConsoleLogger('warn'))

    sock = new sockE(client)

    client.on('auth_qr', ({ qr }) => {
        console.log(chalk.yellow("No paired session, scan this QR with whatsapp:"))
        console.log(qr)
    })
    client.on('auth_paired', ({ credentials }) => {
        console.log(chalk.green(`Paired as ${credentials.meJid}`))
    })

    client.on('connection', async (ev) => {
        if (ev.status === 'open') {
            await onOpen(st).catch(e => { console.error(e); logError(e, 'OPEN_ERROR') })
            return
        }
        sock._connected = false
        stopInt()
        msgId = null
        console.log(chalk.redBright("CONNECTION CLOSED"))
        console.log(chalk.yellow("Reason:"), chalk.white(ev.reason), chalk.yellow("Code:"), chalk.bgRed.white(ev.code ?? 'N/A'))
        fs.appendFileSync(path.join(__dirname, 'disconnect.log'),
            `\n[${new Date().toISOString()}] CONNECTION CLOSED\nReason: ${ev.reason}\nCode: ${ev.code}\nisLogout: ${ev.isLogout}\n==============================\n`)

        const action = closeAction(ev)
        if (action === 'stop') {
            await stopStatus()
            await new Promise((resolve, reject) => {
                pm2.stop('kord-v2', (err, proc) => err ? reject(err) : resolve(proc))
            }).catch(() => process.exit(1))
            return
        }
        if (action === 'reconnect') await reconnectSocket()
    })

    client.on('message', async (ev) => {
        try {
            const m = rawMsg(ev)
            if (!m.key?.id || !m.message) return
            await st.writeMessage(m).catch(() => {})

            if (m.message?.secretEncryptedMessage) {
                await require('./func').handleAntilinkEdit(m, sock, st).catch(e => console.error('antilink edit error', e))
                return
            }
            if (m.message?.protocolMessage) return // handled in message_protocol
            if (m.message?.pollUpdateMessage) return // handled in message_addon

            const ts = Number(m.messageTimestamp) || 0
            if (ev.offline || (ts && ts < bootTime - 120)) return

            const txt = m.message.conversation || m.message.extendedTextMessage?.text || ''
            if (process.env.CMD_LOG && txt) console.log(`[cmd-in] ${m.key.remoteJid} fromMe=${!!m.key.fromMe} : ${txt.slice(0, 120)}`)
            const pfx = String(config().PREFIX || '').replace(/[\[\]]/g, '')
            if (txt && pfx.includes(txt[0]) && Date.now() - lastRamCmd > 60000) {
                lastRamCmd = Date.now()
                ramLog('command')
            }

            antivv(sock, m).catch(() => {})
            await msgHandler.handle({ type: 'notify', messages: [m] }, sock, st)
        } catch (e) {
            console.error('message route error', e)
        }
    })

    client.on('message_protocol', async (ev) => {
        try {
            const m = rawMsg(ev)
            const pm = ev.protocolMessage || m.message?.protocolMessage
            if (process.env.CMD_LOG) console.log('[protocol]', pm?.type, m.key?.remoteJid, pm?.key?.id)
            try { require('fs').appendFileSync('theme-capture.jsonl', JSON.stringify({ t: Date.now(), ev }, (k, v) => v instanceof Uint8Array ? { $bytes: Buffer.from(v).toString('base64') } : typeof v === 'bigint' ? String(v) : v) + '\n') } catch {}
            if (!pm) return
            m.message = { protocolMessage: pm }
            if (pm.type === 0) await antidelete(sock, m, { store: st })
            if (pm.editedMessage && (!msgId || m.key?.id !== msgId.id)) {
                await handleEdit(m, sock, st, config, ownerJid)
                await require('./func').handleAntilinkEdit(m, sock, st).catch(e => console.error('antilink edit error', e))
            }
        } catch (e) {
            console.error('protocol route error', e)
        }
    })

    client.on('message_addon', async (ev) => {
        try {
            if (process.env.CMD_LOG) console.log('[addon]', ev.kind, ev.targetMessageId, ev.decrypted?.selectedOptionNames || '')
            if (ev.kind === 'poll_vote' && !ev.offline) {
                const m = await pollHandler.handleAddon(ev, sock, st, prefix)
                if (m) {
                    const raw = { key: m.key, message: { conversation: m.body }, messageTimestamp: m.timestamp, pushName: m.pushName }
                    await msgHandler.handle({ type: 'notify', messages: [raw] }, sock, st)
                }
            }
            if (ev.kind === 'message_edit') {
                const m = rawMsg(ev)
                const dec = ev.decrypted?.message
                const edited = dec?.protocolMessage?.editedMessage || dec?.editedMessage?.message || dec
                m.message = { protocolMessage: { key: { remoteJid: ev.key.remoteJid, id: ev.targetMessageId, participant: ev.key.participant, participantAlt: ev.key.participantAlt }, editedMessage: edited } }
                if (!msgId || ev.targetMessageId !== msgId.id) {
                    await handleEdit(m, sock, st, config, ownerJid)
                    await require('./func').handleAntilinkEdit(m, sock, st).catch(e => console.error('antilink edit error', e))
                }
            }
        } catch (e) {
            console.error('addon route error', e)
        }
    })

    client.on('group', async (ev) => {
        try {
            const upd = groupEv(ev)
            if (!upd) return
            for (let k of cache.keys()) {
                if (k.includes(upd.id)) cache.delete(k)
            }
            await groupHandler.handle(upd, sock)
        } catch (e) {
            console.error('group route error', e)
        }
    })

    client.on('call', async (ev) => {
        if (!toBoolean(config().REJECT_CALL) || ev.type !== 'offer') return
        const from = ev.callCreatorJid || ev.callerPnJid
        if (!from) return
        try {
            await sock.sendMessage(from, {
                text: config().REJECT_CALL_MSG || `\`\`\`╭━━━━━━ᆫ CALL REJECTED ᄀ━━━━━╮\n┢ Calls Are not allowed at the moment\n┣ My owner will contact you soon..\n┗━━━━━━━━━━━━━━━━━━━━━━━━━━┛\`\`\`\n\n> ${config().BOT_NAME} WhatsApp Bot`
            })
        } catch (e) {
            logError(e, 'CALL_MSG_ERROR')
        }
    })

    await client.connect()
    return sock
}

process.on('SIGINT', async () => {
    console.error("RECEIVED SIGINT..")
    stopInt()
    try { if (client) await client.disconnect() } catch (e) {}
    await sleep(2000)
    await stopStatus()
    process.exit(1)
})

process.on('uncaughtException', async (e) => {
    console.error('Uncaught Exception:', e)
    logError(e, 'UNCAUGHT_EXCEPTION')
    stopInt()
    exRst++
    if (exRst >= 3) {
        console.error(chalk.redBright(`Uncaught exception occurred 3 times consecutively. Exiting...`))
        await stopStatus()
        await sleep(2000)
        process.exit(1)
    }
    console.log(chalk.yellow(`Uncaught exception (${exRst}/3). Restarting socket...`))
    await sleep(2000)
    await reconnectSocket()
})

process.on('unhandledRejection', async (rsn, prm) => {
    console.error('Unhandled Rejection at:', prm, 'reason:', rsn)
    logError(rsn instanceof Error ? rsn : new Error(String(rsn)), 'UNHANDLED_REJECTION')
    stopInt()
    rejRst++
    if (rejRst >= 3) {
        console.error(chalk.redBright(`Unhandled rejection occurred 3 times consecutively. Exiting...`))
        await stopStatus()
        await sleep(2000)
        process.exit(1)
    }
    console.log(chalk.yellow(`Unhandled rejection (${rejRst}/3). Restarting socket...`))
    await sleep(2000)
    await reconnectSocket()
})

module.exports = { sock: startSock }
