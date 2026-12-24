'use strict'

const { randomUUID } = require('crypto')
const { commands } = require('./plugin')
const { getData, storeData } = require('./db')
const { zapo, prefix, toBoolean } = require('./func')
const { smsg } = require('./message')
const dispatcher = require('./handler/cmd')
const config = () => require('../config')
const KEY = 'schdlcmd_timers'
const MAX_DELAY = 7 * 86400000
const stateKey = Symbol.for('kord.commandScheduler.v1')
const state = globalThis[stateKey] ||= { timers: new Map(), queue: Promise.resolve(), epoch: 0, client: null, store: null }

function serial(fn) {
  const task = state.queue.then(fn)
  state.queue = task.catch(() => {})
  return task
}

function valid(job) {
  return job && typeof job.id === 'string' && typeof job.chat === 'string' &&
    typeof job.command === 'string' && typeof job.args === 'string' &&
    Number.isFinite(job.exectime) && job.raw?.key?.id && job.raw?.message &&
    job.chat === (job.raw.key.remoteJidAlt || job.raw.key.remoteJid)
}

async function jobs() {
  const value = await getData(KEY)
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function findCommand(name) {
  return commands.findLast(c => c.cmd?.split('|').some(a => a.trim().toLowerCase() === name))
}

function checkCommand(m, command) {
  const found = findCommand(command)
  if (!found) return 'Unknown command.'
  if (command === 'schdlcmd') return 'Scheduling another schedule is not supported.'
  if (toBoolean(found.pm) && m.isGroup) return 'PM only command.'
  if (toBoolean(found.gc) && !m.isGroup) return 'Group only command.'
  if (toBoolean(found.adminOnly) && (!m.isGroup || !m.isAdmin)) return 'Admin only command.'
  if (toBoolean(found.fromMe) && !m.isCreator) return 'Owner only command.'
  return null
}

const normalize = jid => typeof jid === 'string' ? jid.replace(/:\d+(?=@)/, '') : ''
async function freshAdmin(m) {
  if (!m.isGroup) return false
  const meta = await m.client.groupMetadata(m.chat)
  const aliases = new Set([m.sender, m.lid, m.key.participant, m.key.participantAlt].map(normalize).filter(Boolean))
  return (meta.participants || []).some(p =>
    ['admin', 'superadmin'].includes(p.admin) &&
    [p.id, p.jid, p.phoneNumber, p.lid].some(jid => aliases.has(normalize(jid))))
}

function stopScheduler() {
  state.epoch++
  state.client = null
  for (const timer of state.timers.values()) clearTimeout(timer)
  state.timers.clear()
}

function retry(job, epoch) {
  if (!state.client || state.epoch !== epoch) return
  const timer = setTimeout(() => {
    state.timers.delete(job.id)
    run(job.id, epoch).catch(error => {
      console.error('Scheduled command retry failed:', error.message)
      retry(job, epoch)
    })
  }, 30000)
  timer.unref?.()
  state.timers.set(job.id, timer)
}

function arm(job, epoch) {
  if (!state.client || state.epoch !== epoch || !valid(job)) return
  clearTimeout(state.timers.get(job.id))
  const timer = setTimeout(() => {
    state.timers.delete(job.id)
    run(job.id, epoch).catch(error => {
      console.error('Scheduled command failed:', error.message)
      retry(job, epoch)
    })
  }, Math.min(2147483647, Math.max(1, job.exectime - Date.now())))
  timer.unref?.()
  state.timers.set(job.id, timer)
}

async function run(id, epoch) {
  if (!state.client || state.epoch !== epoch) return
  const client = state.client
  const job = await serial(async () => (await jobs())[id])
  if (!valid(job)) return
  if (job.exectime > Date.now()) return arm(job, epoch)
  const { proto } = await zapo()
  const raw = proto.WebMessageInfo.fromObject({
    ...job.raw,
    messageTimestamp: job.raw.messageTimestamp ?? Math.floor((Number.isFinite(job.setAt) ? job.setAt : job.exectime) / 1000)
  })
  raw.key = { ...job.raw.key }
  const m = await smsg(client, raw, state.store)
  if (!m || m.chat !== job.chat || m.sender !== job.setBy) throw new Error('Scheduled message identity could not be restored')
  m.isAdmin = await freshAdmin(m)
  const denial = checkCommand(m, job.command)
  const banned = await getData('banned') || []
  const disabled = (m.isGroup && toBoolean(config().DISABLE_GRP)) || (!m.isGroup && toBoolean(config().DISABLE_PM))
  if (!state.client || state.epoch !== epoch) return
  const claimed = await serial(async () => {
    if (!state.client || state.epoch !== epoch) return false
    const saved = await jobs()
    if (!saved[id]) return false
    delete saved[id]
    await storeData(KEY, saved)
    return true
  })
  if (!claimed) return
  if (denial) return m.send(`Scheduled ${job.command} cancelled: ${denial}`)
  if (disabled || (Array.isArray(banned) && banned.includes(m.sender))) return
  m.body = `${job.command}${job.args ? ' ' + job.args : ''}`
  m.text = job.args
  m.command = `${prefix || ''}${job.command}`
  await dispatcher.handle(m, client, state.store, false, prefix || '', commands)
}

async function startScheduler(client, store) {
  stopScheduler()
  state.client = client
  state.store = store
  const epoch = state.epoch
  const saved = await serial(jobs)
  let skipped = 0
  for (const job of Object.values(saved)) {
    if (valid(job)) arm(job, epoch)
    else skipped++
  }
  if (skipped) console.warn(`Scheduler: skipped ${skipped} legacy records without a recoverable command/context`)
}

async function scheduleCommand(m, text, cmd, store) {
  try {
    const input = String(text || '').trim()
    if (!input) return m.send(`Usage: ${cmd} 20m ping\n${cmd} list\n${cmd} cancel <id>`)
    if (/^list$/i.test(input)) {
      const saved = await serial(jobs)
      const current = Object.values(saved).filter(job => valid(job) && job.chat === m.chat && (m.isCreator || job.setBy === m.sender))
      return m.send(current.length ? current.map(j => `${j.id}: ${j.command}${j.args ? ' ' + j.args : ''}\n${new Date(j.exectime).toISOString()}`).join('\n\n') : 'No scheduled commands here.')
    }
    const cancel = input.match(/^cancel\s+(\S+)$/i)
    if (cancel) {
      const removed = await serial(async () => {
        const saved = await jobs()
        const job = saved[cancel[1]]
        if (!valid(job) || job.chat !== m.chat || (!m.isCreator && job.setBy !== m.sender)) return false
        delete saved[job.id]
        await storeData(KEY, saved)
        clearTimeout(state.timers.get(job.id))
        state.timers.delete(job.id)
        return true
      })
      return m.send(removed ? 'Schedule cancelled.' : 'Schedule not found.')
    }
    const match = input.match(/^(\d+)(s|m|hr|h|d|w)\s+(\S+)(?:\s+([\s\S]*))?$/i)
    if (!match) return m.send(`Usage: ${cmd} 20m ping (units: s, m, h, hr, d, w)`)
    const delay = Number(match[1]) * ({ s: 1000, m: 60000, h: 3600000, hr: 3600000, d: 86400000, w: 604800000 })[match[2].toLowerCase()]
    if (!Number.isSafeInteger(delay) || delay <= 0 || delay > MAX_DELAY) return m.send('Schedule time must be greater than zero and no more than 7 days.')
    const command = match[3].toLowerCase()
    m.isAdmin = await freshAdmin(m)
    const denial = checkCommand(m, command)
    if (denial) return m.send(denial)
    const { proto } = await zapo()
    const raw = proto.WebMessageInfo.toObject(proto.WebMessageInfo.fromObject(m.data), { bytes: String, longs: String })
    raw.key = { ...m.data.key }
    const job = { id: randomUUID(), chat: m.chat, setBy: m.sender, setAt: Date.now(), command, args: match[4] || '', exectime: Date.now() + delay, raw }
    if (!valid(job)) throw new Error('Message context could not be saved')
    await serial(async () => {
      const saved = await jobs()
      saved[job.id] = job
      await storeData(KEY, saved)
    })
    state.store = store || state.store
    arm(job, state.epoch)
    return m.send(`✓ ${command} scheduled for ${match[1]}${match[2]}\nID: ${job.id}`)
  } catch (error) {
    console.error('Schedule error:', error.message)
    return m.send('Unable to save the schedule. Please try again.')
  }
}

module.exports = { scheduleCommand, startScheduler, stopScheduler }
