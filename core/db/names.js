function normalizeJid(jid) {
  if (typeof jid !== 'string') return ''
  jid = jid.trim()
  if (/^\d+$/.test(jid)) return `${jid}@s.whatsapp.net`
  const match = jid.match(/^([^@\s]+)@([^@\s]+)$/)
  if (!match) return ''
  const user = match[1].split(':')[0].split('_')[0]
  const server = match[2] === 'c.us' ? 's.whatsapp.net' : match[2]
  return user ? `${user}@${server}` : ''
}

function isPerson(jid) {
  return /@(s\.whatsapp\.net|lid)$/.test(jid)
}

function senderJids(message) {
  const key = message?.key
  if (!key || key.fromMe || key.remoteJid === 'status@broadcast') return []
  const group = key.remoteJid?.endsWith('@g.us')
  const ids = group
    ? [key.participant || message.participant, key.participantAlt]
    : [key.remoteJid, key.remoteJidAlt]
  return [...new Set(ids.map(normalizeJid).filter(isPerson))]
}

function displayName(value) {
  return typeof value === 'string' ? value.trim() : ''
}

module.exports = { normalizeJid, isPerson, senderJids, displayName }
