const { kord, wtype } = require("../core")

kord({
  cmd: "fetch",
  desc: "Fetch and send a file from URL",
  fromMe: wtype,
  type: "downloader"
}, async (m, text) => {
  try {
  const url = text
  if (!url) return m.reply("give me a url")
  await m.client.sendFileUrl(m.chat, url, "", m)
 } catch (err) {
    console.error("error in fetch", err)
    return await m.sendErr(err)
}
 })