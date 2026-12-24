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
  npmstalk,
  duckduckgo,
  searchBing,
  audioCut,
  ytaudio,
  ytvideo,
  imgWlp,
  prefix,
  searchYahoo } = require("../core")
const gis = require('g-i-s')
const { Jimp } = require('jimp');
const { promisify } = require('util')
const { v4: uuidv4 } = require('uuid')
const gisPromise = promisify(gis)
const FormData = require('form-data')
const fetch = require('node-fetch')
const crypto = require('crypto')
const yts = require("yt-search")
const ffmpeg = require('fluent-ffmpeg')
const fs = require('fs')
kord(
{
        cmd: "websearch|search",
        desc: "search the web based on given query",
        fromMe: wtype,
        react: "🔎",
        type: "search",
}, async (m, text) => {
        let q
        if (!text) { 
           q = m.quoted?.text
        } else {
        q = text
        }
        if (!q) return m.send("_*reply/provide a query!*_")
         m.react("🔎")
         var res = await duckduckgo(q)
         if (!res.length) return m.send("_no results found_")
         const formatted = res.map((item, index) => {
  const fullLink = decodeURIComponent(item.link.split('uddg=')[1].split('&')[0])
  return `
➔ *Result ${index + 1}*
*❖ Title:* ${item.title}
*➔ Link:* ${fullLink}
*° Description:* ${item.description}
──────────────────────────────
`
}).join('\n')
        m.react("")
        return m.send(formatted)
})


kord({
        cmd: "img|image",
        desc: "search images based on query",
        fromMe: wtype,
        react: "🖼️",
        type: "search",
}, async (m, text) => {
        let q = text || m.quoted?.text
        if (!q) return m.send("_*Reply to a message or provide a search query!*_")
        const match = q.match(/^(\d+)\s+(.+)/)
        const count = match ? Math.min(parseInt(match[1]), 10) : 1
        q = match ? match[2] : q

        m.react("⏳")
        try {
                const imgs = await imgWlp(q)
                if (!imgs || imgs.length === 0) return m.send("_Sorry, I found nothing..._")
                const selected = imgs.slice(0, count)
                for (let img of selected) {
                        await m.send(img, {}, "image")
                }
                m.react("")
                await m.sendPillButtons(`_Images for: ${q}_`, [
                        { id: `${prefix}img ${count} ${q}`, text: '🔄 More' }
                ], { title: 'Image Search' })
        } catch (err) {
                console.error(err)
                m.send("_Failed to fetch images._")
        }
})

kord({
        cmd: "npm",
        desc: "gives description of a given npm package",
        fromMe: wtype,
        react: "📦",
        type: "search",
}, async (m, text) => {
        if (!text) return m.send(`_*provide a npm package*_\n_Example: ${prefix}npm axios`)
        var n = await npmstalk(text)
        return m.send(`\`\`\`❏ NPM PACKAGE INFO ❏ 
➥ _*Name:*_ ${n.name}
➥ _*Lastest Version:*_ ${n.versionLatest}
➥ _*Published Version:*_ ${n.versionPublish}
➥ _*Published Time:*_ ${n.publishTime}
➥ _*Latest Published Time:*_ ${n.latestPublishTime}
➥ _*Latest Dependencies:*_ ${n.latestDependencies}\`\`\``)
})


function buildStringToSign(
    method,
    uri,
    accessKey,
    dataType,
    signatureVersion,
    timestamp
) {
    return [method, uri, accessKey, dataType, signatureVersion, timestamp].join(
        '\n'
    )
}
function sign(signString, accessSecret) {
    return crypto
        .createHmac('sha1', accessSecret)
        .update(Buffer.from(signString, 'utf-8'))
        .digest()
        .toString('base64')
}
kord({
  cmd: "shazam|findaudio|find|identifyaudio",
  desc: "identify song from replied video/audio",
  fromMe: wtype,
  react: "🎶",
  type: "search",
}, async (m, text) => {
  const selfMedia = !!(m.audio || m.video || (m.msg && (m.msg.audioMessage || m.msg.videoMessage)));
  const quotedMedia = !!(m.quoted && (m.quoted.audio || m.quoted.video || m.quoted.sticker));
  if (!(selfMedia || quotedMedia)) {
    return await m.send("❦ *Reply to an audio/video msg*");
  }

  let media = null;
  let daa = null;

  try {
    if (m.quoted?.sticker && !m.quoted.audio && !m.quoted.video) {
      let aud = m.quoted.audioMessage
      if (!aud) {
        const orig = await m.getQuotedObj().catch(() => null)
        aud = orig?.msg?.audioMessage || orig?.message?.audioStickerMessage?.message?.stickerMessage?.audioMessage
      }
      if (!aud) return await m.send("❦ *that sticker has no sound*");
      const abuf = await m.client.downloadMediaMessage({ message: { audioMessage: aud } })
      const fs = require('fs')
      const path = require('path')
      media = path.join(global.bin || 'core/bin', `shazam-${Date.now()}.ogg`)
      fs.mkdirSync(path.dirname(media), { recursive: true })
      fs.writeFileSync(media, Buffer.from(abuf))
    } else {
      media = await m.client.dlandsave(quotedMedia ? m.quoted : m);
    }

    const opt = {
      host: 'identify-eu-west-1.acrcloud.com',
      endpoint: '/v1/identify',
      signature_version: '1',
      data_type: 'audio',
      secure: true,
      access_key: '8c21a32a02bf79a4a26cb0fa5c941e95',
      access_secret: 'NRSxpk6fKwEiVdNhyx5lR0DP8LzeflYpClNg1gze',
    };

    daa = await audioCut(media, 0, 15);
    const data = daa.data;
    const timestamp = Math.floor(Date.now() / 1000);

    const stringToSign = buildStringToSign('POST', opt.endpoint, opt.access_key, opt.data_type, opt.signature_version, timestamp);
    const signature = sign(stringToSign, opt.access_secret);

    const form = new FormData();
    form.append('sample', data, 'sample.mp3');
    form.append('sample_bytes', data.length);
    form.append('access_key', opt.access_key);
    form.append('data_type', opt.data_type);
    form.append('signature_version', opt.signature_version);
    form.append('signature', signature);
    form.append('timestamp', timestamp);

    const res = await fetch(`https://${opt.host}${opt.endpoint}`, { method: 'POST', body: form });
    const { status, metadata } = await res.json();

    if (status?.code === 0 && metadata?.music?.length > 0) {
      const track = metadata.music[0];
      let ytInfo = null;
      try {
        const ytResults = await yts(`${track.title} ${track.artists[0].name}`);
        ytInfo = ytResults.videos[0];
      } catch (error) {
        console.error("YouTube search error:", error);
      }

      const vid = ytInfo?.videoId || track.external_metadata?.youtube?.vid || null;
      const finalUrl = vid ? `https://youtu.be/${vid}` : null;
      const title = `${track.title} - ${track.artists.map(a => a.name).join(", ")}`;
      const thumbUrl = ytInfo?.thumbnail ||
        (track.external_metadata?.spotify?.album?.id ? `https://i.scdn.co/image/${track.external_metadata.spotify.album.id}` : null);

      let thumb = null;
      if (thumbUrl) {
        try {
          const tRes = await fetch(thumbUrl);
          if (tRes.ok) {
            const thumbData = Buffer.from(await tRes.arrayBuffer());
            try {
              const img = await Jimp.read(thumbData);
              img.cover({ w: 120, h: 120 });
              thumb = await img.getBuffer('image/jpeg', { quality: 85 });
            } catch (e) {
              console.error("Jimp resize failed, using raw thumbnail:", e.message);
              thumb = thumbData;
            }
          }
        } catch (e) {
          console.error("Thumbnail fetch failed:", e.message);
          thumb = null;
        }
      }

      if (!finalUrl) {
        return await m.send(`❦ *Audio Found!*\n\n➤ *Title*: ${track.title}\n➤ *Artist*: ${track.artists.map(a => a.name).join(", ")}\n➤ *Album*: ${track.album.name}\n\n_No YouTube link found for download._`);
      }

      const bodyText = `_*Audio Found!*_\n\n` +
        `➤ *Title*: ${track.title}\n` +
        `➤ *Artist*: ${track.artists.map(a => a.name).join(", ")}\n` +
        `➤ *Album*: ${track.album.name}\n` +
        `➤ *Released*: ${track.release_date || "N/A"}\n\n` +
        `*_Listen On:_*\n` +
        `➤ *Spotify*: ${track.external_metadata?.spotify?.track?.id ? `https://open.spotify.com/track/${track.external_metadata.spotify.track.id}` : "N/A"}\n` +
        `➤ *YouTube*: ${finalUrl}\n\n` +
        (ytInfo ? `*YouTube Info:*\n` +
          `➤ *Views*: ${ytInfo.views.toLocaleString()}\n` +
          `➤ *Duration*: ${ytInfo.duration.timestamp}\n` +
          `➤ *Uploaded*: ${ytInfo?.ago || "N/A"}\n\n` : '') +
        `_Choose a format to download:_`;

      await m.client.relayMessage(m.chat, {
        buttonsMessage: {
          text: bodyText,
          contentText: bodyText,
          footerText: '「 𝙆𝙤𝙧𝙙 - 𝘼𝙞 」',
          locationMessage: {
            name: title,
            address: "YouTube Download",
            jpegThumbnail: thumb
          },
          buttons: [
            { buttonId: `${prefix}ytmp3 ${finalUrl}`, buttonText: { displayText: '🎵 Audio' }, type: 1 },
            { buttonId: `${prefix}ytmp4 ${finalUrl}`, buttonText: { displayText: '🎬 Video' }, type: 1 }
          ],
          headerType: 6
        }
      });

    } else {
      return await m.send("_Couldn't find that song..._");
    }
  } catch (error) {
    console.error(error);
    return await m.send(`Error: ${error.message || error}`);
  } finally {
    const filesToDelete = [media, daa?.path].filter(Boolean);
    for (const file of filesToDelete) {
      if (fs.existsSync(file)) {
        try { fs.unlinkSync(file); } catch (err) { console.error("Failed to delete temp file:", file, err); }
      }
    }
  }
});


kord({
  cmd: "element",
  desc: "get info of a periodic element",
  fromMe: wtype,
  type: "tools",
}, async (m, text) => {
  try {
  if (!text) return await m.send(`*𝌫 Provide an element name!*\n_example: ${prefix}element Hydrogen`)
  const elementName = encodeURIComponent(text)
      var apiUrl = `https://api.popcat.xyz/periodic-table?element=${elementName}`
      var data = await m.axios(apiUrl)
            if (data.name) {
              const imageUrl = data.image
      const responseText = `
*✠ Element Name:* ${data.name}
*✠ Symbol:* ${data.symbol}
*✠ Atomic Number:* ${data.atomic_number}
*✠ Atomic Mass:* ${data.atomic_mass}
*✠ Period:* ${data.period}
*✠ Phase:* ${data.phase}
*✠ Discovered By:* ${data.discovered_by}

*❍ Summary:* ${data.summary}
`

      await m.send(imageUrl, { caption: responseText, quoted: m}, "image")
            } else {
              return await m.send("_nothing found.._")
            }
} catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})