const axios = require('axios')
const fetch = require('node-fetch')
const cheerio = require('cheerio')
const config = () => require('../config')
const FormData = require('form-data')
const cookie = require('cookie')
const Jimp = require('jimp')
const geminiKey = config().GEMINI_APIKEY
const openaikey = config().OPENAI_GPT_KEY
const fs = require('fs')
const fsPromises = fs.promises
const path = require('path')
const crypto = require('crypto')
const { commands } = require("./plugin")

const { get_ytmp3 } = require("./hm")

const KORD_API = (process.env.KORD_API_URL || process.env.KORD_API || 'https://api.kordai.tech/api').replace(/\/$/, '')
const KORD_API_FALLBACK = (process.env.KORD_API_FALLBACK_URL || KORD_API).replace(/\/$/, '')

function swapKordHost(url) {
  if (typeof url !== 'string') return null
  const pairs = [
    [KORD_API, KORD_API_FALLBACK],
  ]
  for (const [a, b] of pairs) {
    if (!a || !b || a === b) continue
    if (url.startsWith(a)) return b + url.slice(a.length)
    if (url.startsWith(b)) return a + url.slice(b.length)
  }
  return null
}

async function kordFetch(url, opts = {}) {
  const alt = swapKordHost(url)
  let r
  try {
    r = await fetch(url, opts)
  } catch (e) {
    if (!alt) throw e
    console.error(`kord primary unreachable, trying fallback domain: ${e.message}`)
    return await fetch(alt, opts)
  }
  if (!r.ok && alt) {
    console.error(`kord primary HTTP ${r.status}, trying fallback domain`)
    return await fetch(alt, opts)
  }
  return r
}

function extractYtId(input) {
  if (!input) return null
  const s = String(input).trim()
  let m = s.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/|live\/)|youtu\.be\/|music\.youtube\.com\/watch\?v=)([\w-]{11})/)
  if (m) return m[1]
  m = s.match(/[?&]v=([\w-]{11})/)
  if (m) return m[1]
  if (/^[\w-]{11}$/.test(s)) return s
  return null
}

function pickUrl(v) {
  if (!v) return null
  if (Array.isArray(v)) return v[0] || null
  if (typeof v === 'string' && /^https?:\/\//i.test(v)) return v
  return null
}

async function kordGet(pathOrUrl, options = {}) {
  let urls
  if (/^https?:\/\//i.test(pathOrUrl)) {
    const alt = swapKordHost(pathOrUrl)
    urls = alt && alt !== pathOrUrl ? [pathOrUrl, alt] : [pathOrUrl]
  } else {
    const p = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`
    const bases = KORD_API === KORD_API_FALLBACK ? [KORD_API] : [KORD_API, KORD_API_FALLBACK]
    urls = bases.map(b => `${b}${p}`)
  }
  let lastErr
  for (const u of urls) {
    try {
      const response = await axios({
        method: 'GET',
        url: u,
        headers: { 'User-Agent': 'Mozilla/5.0' },
        ...options,
      })
      return response.data
    } catch (e) {
      lastErr = e
      if (urls.length > 1) console.error(`kord GET ${u} failed, trying next: ${e.message}`)
    }
  }
  throw lastErr
}

async function fetchKordJson(url) {
  const r = await kordFetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', accept: 'application/json' } })
  const t = await r.text()
  let j
  try { j = JSON.parse(t) } catch { throw new Error(`Bad JSON from ${url} (HTTP ${r.status})`) }
  if (!r.ok) throw new Error(j?.message || j?.error || `HTTP ${r.status} from ${url}`)
  return j
}

async function resToBuffer(r) {
  if (typeof r.buffer === 'function') return await r.buffer()
  return Buffer.from(await r.arrayBuffer())
}

async function ytdetails(url) {
  const d = await fetchKordJson(`${KORD_API}/ytdetails?url=${encodeURIComponent(url)}`)
  const inner = d?.data || {}
  const title = inner.title || d.title
  if (!title) throw new Error(d?.message || 'ytdetails: no title returned')
  return {
    title,
    author: inner.author || d.author || null,
    thumbnail: inner.thumbnail || d.thumbnail || null,
    id: inner.id || extractYtId(url),
    raw: d,
  }
}


const { youtubeDownload, youtubeId, resolveYoutubeInput, parseYoutubeQuality } = (function () {
const fetch = require('node-fetch')

async function youtubeDownload(input, format, base, quality = 720) {
  const params = new URLSearchParams({ url: input, format })
  if (format === 'mp4') params.set('quality', String(quality))
  const response = await fetch(`${base}/yt-download?${params}`, {
    headers: { 'User-Agent': 'KordBot/1.0', Accept: 'application/json' },
    signal: AbortSignal.timeout(150000),
  })
  let data
  try { data = await response.json() } catch { throw new Error('The download service returned an invalid response. Please try again.') }
  if (!response.ok || !data.success || !data.url) throw new Error(data.message || 'YouTube download failed. Please try again shortly.')
  return { ...data, url: `${base}/yt-stream?${params}` }
}


function youtubeId(input) {
  if (typeof input !== 'string') return null
  const text = input.trim()
  if (/^[\w-]{11}$/.test(text)) return text
  try {
    const u = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
    if (u.hostname === 'youtu.be') return /^[\w-]{11}$/.test(u.pathname.slice(1)) ? u.pathname.slice(1) : null
    if (!['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(u.hostname)) return null
    const id = u.pathname === '/watch' ? u.searchParams.get('v') : u.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{11})\/?$/)?.[1]
    return /^[\w-]{11}$/.test(id || '') ? id : null
  } catch { return null }
}

async function resolveYoutubeInput(input, search) {
  const source = String(input || '').trim()
  if (!source) throw new Error('Provide a YouTube link or a search title.')
  const urls = source.match(/https?:\/\/[^\s<>]+/g) || []
  const id = youtubeId(source) || urls.map(youtubeId).find(Boolean)
  if (id) return { url: `https://www.youtube.com/watch?v=${id}` }
  if (urls.length) throw new Error('Provide a valid YouTube video link.')
  let result
  try { result = await search(source) } catch { /* Fall back to the same public search page. */ }
  const first = result?.videos?.find(item => youtubeId(item.url))
  if (first) return first
  const params = new URLSearchParams({ search_query: source, hl: 'en', gl: 'US' })
  const response = await fetch(`https://www.youtube.com/results?${params}`, {
    headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'text/html' },
    signal: AbortSignal.timeout(20000), size: 5 * 1024 * 1024,
  })
  if (!response.ok) throw new Error('YouTube search is unavailable. Please provide a direct YouTube video link.')
  const html = await response.text()
  const assignment = /(?:var\s+)?ytInitialData\s*=\s*(?=\{)/.exec(html)
  let data
  try {
    if (!assignment) throw new Error('Missing search data')
    const begin = assignment.index + assignment[0].length
    let depth = 0, quoted = false, escaped = false, finish = -1
    for (let i = begin; i < html.length; i++) {
      const char = html[i]
      if (quoted) {
        if (escaped) escaped = false
        else if (char === '\\') escaped = true
        else if (char === '"') quoted = false
      } else if (char === '"') quoted = true
      else if (char === '{') depth++
      else if (char === '}' && --depth === 0) { finish = i + 1; break }
    }
    if (finish < 0) throw new Error('Incomplete search data')
    data = JSON.parse(html.slice(begin, finish))
    if (!data.contents || typeof data.contents !== 'object') throw new Error('Missing search contents')
  } catch {
    throw new Error('YouTube search returned an unreadable page. Please provide a direct YouTube video link.')
  }
  const gates = [data.contents]
  while (gates.length) {
    const node = gates.pop()
    if (!node || typeof node !== 'object') continue
    const promo = node.backgroundPromoRenderer
    if (promo && /Confirm your age|Sign in to confirm|Before you continue to YouTube/i.test(JSON.stringify(promo))) {
      throw new Error('YouTube requires sign-in for this search. Please provide a direct YouTube video link.')
    }
    for (const child of Object.values(node)) gates.push(child)
  }
  const stack = [data.contents]
  while (stack.length) {
    const node = stack.pop()
    if (!node || typeof node !== 'object') continue
    if (node.playlistRenderer || node.compactPlaylistRenderer ||
        (node.lockupViewModel && node.lockupViewModel.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO')) continue
    const video = node.videoRenderer || node.compactVideoRenderer
    if (video && /^[\w-]{11}$/.test(video.videoId || '')) {
      const title = video.title?.simpleText || video.title?.runs?.map(part => part.text || '').join('') || 'YouTube'
      return { url: `https://www.youtube.com/watch?v=${video.videoId}`, title }
    }
    const card = node.lockupViewModel
    if (card?.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO' && /^[\w-]{11}$/.test(card.contentId || '')) {
      const title = card.metadata?.lockupMetadataViewModel?.title?.content || 'YouTube'
      return { url: `https://www.youtube.com/watch?v=${card.contentId}`, title }
    }
    const children = Object.values(node)
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i])
  }
  throw new Error('No YouTube videos found for your query.')
}


function parseYoutubeQuality(input) {
  const source = String(input || '').trim()
  const match = source.match(/(?:^|\s)(?:--quality(?:=|\s+)(\d+)p?|(\d+)p)\s*$/i)
  if (!match) return { source, quality: 720 }
  const quality = Number(match[1] || match[2])
  if (![360, 720, 1080].includes(quality)) throw new Error('Choose 360p, 720p or 1080p.')
  return { source: source.slice(0, match.index).trim(), quality }
}
return { youtubeDownload, youtubeId, resolveYoutubeInput, parseYoutubeQuality }
})()
async function ytaudio(url) { return youtubeDownload(url, 'mp3', KORD_API) }
async function ytvideo(url, quality = 720) { return youtubeDownload(url, 'mp4', KORD_API, quality) }

async function textMaker(baseUrl, textInputs, selectedOptions = {}) {
  if (!baseUrl || !Array.isArray(textInputs) || textInputs.length === 0) {
    throw new Error("Invalid inputs provided");
  }

  const serviceHost = new URL(baseUrl).origin + "/";

  const initialResponse = await fetch(baseUrl, {
    method: "GET",
    headers: {
      "User-Agent": "Mozilla/5.0",
    },
  });

  const pageHtml = await initialResponse.text();

  let cookieHeader = "";
  const setCookieHeader = initialResponse.headers.raw?.()["set-cookie"];
  if (setCookieHeader?.length) {
    cookieHeader = setCookieHeader.map((c) => c.split(";")[0]).join("; ");
  }

  const $ = cheerio.load(pageHtml);

  const token = $('input[name="token"]').attr("value");
  const buildServer = $('input[name="build_server"]').attr("value");
  const buildServerId = $('input[name="build_server_id"]').attr("value");
  const effectId = new URL(baseUrl).pathname.match(/(\d+)\.html$/)?.[1] ||
    new URL(baseUrl).pathname.match(/\d+/)?.[0];

  if (!token || !buildServer || !buildServerId || !effectId) {
    throw new Error("Failed to extract required effect metadata");
  }

  const formData = new FormData();

  textInputs.forEach((text) => {
    formData.append("text[]", String(text).trim());
  });

  formData.append("token", token);
  formData.append("build_server", buildServer);
  formData.append("build_server_id", buildServerId);
  formData.append("id", effectId);
  formData.append("submit", "GO");

  const radioSelections = {};
  $('input[type="radio"][name]').each((_, el) => {
    const name = $(el).attr("name");
    const value = $(el).attr("value");
    const title = ($(el).attr("data-title") || "").trim().toLowerCase();

    if (!name || !value) return;

    const group = name.replace(/\[radio\]$/, "");
    const requested = selectedOptions[group];

    if (requested && title === String(requested).trim().toLowerCase()) {
      radioSelections[name] = value;
    } else if (!(name in radioSelections)) {
      radioSelections[name] = value;
    }
  });

  Object.entries(radioSelections).forEach(([name, value]) => {
    formData.append(name, value);
  });

  $("select[name]").each((_, el) => {
    const name = $(el).attr("name");
    if (!name) return;

    const requested = selectedOptions[name];
    const optionValues = $(el).find("option").map((_, opt) => $(opt).attr("value")).get();
    const chosen =
      requested && optionValues.includes(String(requested))
        ? String(requested)
        : $(el).find("option[selected]").attr("value") || optionValues[0];

    if (chosen != null) {
      formData.append(name, chosen);
    }
  });

  const processResponse = await fetch(baseUrl, {
    method: "POST",
    headers: {
      "Accept": "*/*",
      "User-Agent": "Mozilla/5.0",
      "Referer": baseUrl,
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      ...formData.getHeaders(),
    },
    body: formData,
  });

  const processHtml = await processResponse.text();
  const $process = cheerio.load(processHtml);

  const rawFormValue =
    $process('input[name="form_value_input"]').attr("value") ||
    $process("#form_value").first().text().trim();

  if (!rawFormValue) {
    return {
      status: false,
      error: "No form_value found",
    };
  }

  let processData;
  try {
    const decodedFormValue = cheerio.load(`<div id="decoded">${rawFormValue}</div>`)("#decoded").text();
    processData = JSON.parse(decodedFormValue);
  } catch (e) {
    return {
      status: false,
      error: "Failed to parse form_value JSON",
      rawFormValue,
    };
  }

  const imageFormData = new FormData();
  imageFormData.append("id", processData.id);

  (processData.text || []).forEach((text) => {
    imageFormData.append("text[]", text);
  });

  imageFormData.append("token", processData.token);
  imageFormData.append("build_server", processData.build_server);
  imageFormData.append("build_server_id", processData.build_server_id);
  Object.entries(processData).forEach(([key, value]) => {
    if (/^radio\d+$/.test(key) && value?.radio) {
      imageFormData.append(`${key}[radio]`, value.radio);
    }
  });

  $("select[name]").each((_, el) => {
    const name = $(el).attr("name");
    if (!name) return;

    const requested = selectedOptions[name];
    const optionValues = $(el).find("option").map((_, opt) => $(opt).attr("value")).get();
    const chosen =
      requested && optionValues.includes(String(requested))
        ? String(requested)
        : $(el).find("option[selected]").attr("value") || optionValues[0];

    if (chosen != null) {
      imageFormData.append(name, chosen);
    }
  });

  const imageResponse = await fetch(serviceHost + "effect/create-image", {
    method: "POST",
    headers: {
      "Accept": "*/*",
      "User-Agent": "Mozilla/5.0",
      "Referer": baseUrl,
      "X-Requested-With": "XMLHttpRequest",
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      ...imageFormData.getHeaders(),
    },
    body: imageFormData,
  });

  const result = await imageResponse.json();

  if (!result?.image) {
    return {
      status: false,
      error: "No image in response",
      result,
    };
  }

  return {
    status: !!result.success,
    url: processData.build_server + result.image,
    image: result.image,
    sessionId: result.session_id,
  };
}


async function tt(url) {
  try {
    return await kordGet(`/tiktok?url=${encodeURIComponent(url)}`)
  } catch (err) {
    return err
  }
}



async function insta(url) {
  try {
	return await kordGet(`/insta?url=${encodeURIComponent(url)}`)
  } catch (e) {
    return e
  }
}

async function fb(url) {
	try {
          const ur = `https://serverless-tooly-gateway-6n4h522y.ue.gateway.dev/facebook/video?url=${encodeURIComponent(url)}`
          const r = await axios.get(ur) 
          if (r.status == 200) {
            const yay = await r.data
            return yay
          }
	} catch (e) {
		return e
	}
}
async function xdl(url) {
  try {
	var dlData = await kordGet(`/xdl?url=${url}`)
return dlData
} catch(e) {
  return e
}
}

function screenshotDims(device) {
  const d = String(device || 'desktop').toLowerCase()
  if (d === 'phone' || d === 'mobile') return { width: 390, height: 844 }
  if (d === 'tablet' || d === 'tab') return { width: 768, height: 1024 }
  if (d === 'full') return { width: 1280, height: 2000 }
  return { width: 1280, height: 800 }
}

async function screenshot(targetUrl, width = 1280, height = 800) {
  if (!targetUrl) throw new Error('screenshot: url required')
  let u
  try { u = new URL(targetUrl) } catch { throw new Error('screenshot: invalid url') }
  if (!/^https?:$/.test(u.protocol)) throw new Error('screenshot: url must be http/https')
  const host = u.hostname.toLowerCase()
  if (host === 'localhost' || host.startsWith('127.') || host === '[::1]' || host.endsWith('.local') || host === '::1') {
    throw new Error('screenshot: localhost/private hosts blocked')
  }
  const w = Math.min(1920, Math.max(320, parseInt(width, 10) || 1280))
  const h = Math.min(5000, Math.max(320, parseInt(height, 10) || 800))
  const apiUrl = `${KORD_API}/screenshot?url=${encodeURIComponent(u.toString())}&width=${w}&height=${h}`
  const r = await kordFetch(apiUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } })
  if (!r.ok) {
    let msg = `screenshot HTTP ${r.status}`
    try { const j = await r.json(); msg = j?.message || j?.error || msg } catch {}
    throw new Error(msg)
  }
  const buf = await resToBuffer(r)
  if (!buf.length) throw new Error('screenshot: empty image')
  return {
    buffer: buf,
    engine: r.headers.get('x-screenshot-engine') || null,
    target: r.headers.get('x-screenshot-target') || u.toString(),
    contentType: r.headers.get('content-type') || 'image/png',
    width: w,
    height: h,
  }
}

async function ss(url, type) {
  const dims = typeof type === 'object' && type !== null
    ? { width: type.width || 1280, height: type.height || 800 }
    : screenshotDims(type)
  const shot = await screenshot(url, dims.width, dims.height)
  return shot.buffer
}


const binDir = path.join(__dirname, 'bin')
if (!fs.existsSync(binDir)) fs.mkdirSync(binDir)
const labsVoiceID = require('./store/aitts')


async function elevenlabs(text, id) {
  const voiceKey = (id || 'josh').toLowerCase().trim()
  if (!voiceKey || !labsVoiceID[voiceKey]) throw new Error('Voice key not found or invalid')
  const voiceID = labsVoiceID[voiceKey].voice_id
  const voiceURL = `https://api.elevenlabs.io/v1/text-to-speech/${voiceID}/stream`
  const tempFilePath = path.join(binDir, `tts-${Date.now()}.mp3`)
  try {
    const response = await axios({
      method: 'POST',
      url: voiceURL,
      data: {
        text,
        voice_settings: { stability: 0.5, similarity_boost: 0.5 },
        model_id: 'eleven_monolingual_v1'
      },
      headers: {
        Accept: 'audio/mpeg',
        'xi-api-key': config().ELEVENLABS_APIKEY || "sk_73fe9a43f6921bf115f95ee545c4c08d171d071399922570",
        'Content-Type': 'application/json'
      },
      responseType: 'stream'
    })
    const writer = fs.createWriteStream(tempFilePath)
    response.data.pipe(writer)
    await new Promise((resolve, reject) => {
      writer.on('finish', resolve)
      writer.on('error', reject)
    })
    const buffer = await fsPromises.readFile(tempFilePath)
    await fsPromises.unlink(tempFilePath)
    return buffer
  } catch (e) {
    try { await fsPromises.unlink(tempFilePath) } catch {}
    throw new Error(`ElevenLabs API error: ${e.message}`)
  }
}
  
async function kordUpscaleBuffer(imageBuffer, scale = '2') {
  const s = String(scale || '2')
  const valid = ['2', '3', '4', 2, 3, 4].map(String).includes(s) ? s : '2'
  const form = new FormData()
  form.append('image', Buffer.from(imageBuffer), { filename: 'photo.jpg', contentType: 'image/jpeg' })
  form.append('scale', valid)
  const r = await kordFetch(`${KORD_API}/upscale`, {
    method: 'POST',
    headers: { 'User-Agent': 'Mozilla/5.0', ...form.getHeaders() },
    body: form,
  })
  const ct = (r.headers.get('content-type') || '').toLowerCase()
  if (!r.ok) {
    let msg = `upscale HTTP ${r.status}`
    try { const j = JSON.parse(await r.text()); msg = j?.message || j?.error || msg } catch {}
    throw new Error(msg)
  }
  if (ct.includes('application/json')) {
    const j = await r.json()
    const u = j?.url || j?.data?.url || j?.output?.[0]
    if (!u) throw new Error(j?.message || 'upscale: no image url returned')
    const img = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' } })
    if (!img.ok) throw new Error(`upscale download HTTP ${img.status}`)
    return { buffer: await resToBuffer(img), url: u, engine: 'pixelcut', contentType: img.headers.get('content-type') || 'image/jpeg' }
  }
  const buf = await resToBuffer(r)
  if (!buf.length) throw new Error('upscale: empty image')
  return {
    buffer: buf,
    url: null,
    engine: r.headers.get('x-upscale-engine') || 'sharp',
    contentType: r.headers.get('content-type') || 'image/jpeg',
  }
}

async function remini(imageBuffer, mode) {
  const out = await kordUpscaleBuffer(imageBuffer, '2')
  return out.buffer
}


async function upscaleImage(input, scale = '2') {
  let buf
  if (Buffer.isBuffer(input)) {
    buf = input
  } else if (typeof input === 'string' && /^https?:\/\//i.test(input)) {
    const r = await fetch(input, { headers: { 'User-Agent': 'Mozilla/5.0' } })
    if (!r.ok) throw new Error(`upscale input download HTTP ${r.status}`)
    buf = await resToBuffer(r)
  } else if (typeof input === 'string' && fs.existsSync(input)) {
    buf = await fsPromises.readFile(input)
  } else {
    throw new Error('Input must be a URL, Buffer, or valid local file path')
  }
  const out = await kordUpscaleBuffer(buf, scale)
  return out.buffer
}

function normalizeMediaFireUrl(url) {
  if (!url) throw new Error('MediaFire URL is required');
  const parsed = new URL(url);
  if (!parsed.hostname.includes('mediafire.com')) throw new Error('Not a MediaFire URL');
  return parsed.toString();
}

function firstMatch(text, regex) {
  const match = text.match(regex);
  return match ? match[1] : null;
}

function decodeHtmlEntities(str) {
  if (!str) return str;
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

async function mediaFire(url) {
  const sourceUrl = normalizeMediaFireUrl(url);
  const res = await fetch(sourceUrl, {
    headers: {
      'user-agent': 'Mozilla/5.0',
      'accept-language': 'en-US,en;q=0.9'
    }
  });

  const html = await res.text();
  if (!res.ok) throw new Error(`MediaFire page request failed: ${res.status}`);

  const directUrl = decodeHtmlEntities(
    firstMatch(html, /<a[^>]+id="downloadButton"[^>]+href="([^"]+)"/i) ||
    firstMatch(html, /<a[^>]+aria-label="Download file"[^>]+href="([^"]+)"/i)
  );

  if (!directUrl) throw new Error('Direct download URL not found');

  const filename = decodeHtmlEntities(
    firstMatch(html, /<div[^>]+class="dl-btn-label"[^>]+title="([^"]+)"/i) ||
    firstMatch(html, /<div[^>]+class="dl-btn-label"[^>]*>([^<]+)</i) ||
    decodeURIComponent(new URL(directUrl).pathname.split('/').pop() || '')
  );

  const downloadButtonBlock = firstMatch(html, /<a[^>]+(?:id="downloadButton"|aria-label="Download file")[\s\S]*?<\/a>/i) || '';
  const size = firstMatch(downloadButtonBlock, /\(([^)]+)\)/);
  const uploadedText = decodeHtmlEntities(
    firstMatch(html, /<div[^>]+class="DLExtraInfo-sectionDetails"[^>]*>([\s\S]*?)<\/div>/i)?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() || ''
  ) || null;

  return {
    provider: 'mediafire',
    url: sourceUrl,
    filename,
    directUrl,
    size,
    uploadedText,
    raw: {
      title: filename,
      infoLink: decodeHtmlEntities(firstMatch(html, /<div[^>]+class="dl-utility-nav"[\s\S]*?<a[^>]+href="([^"]+)"/i)),
      repair: decodeHtmlEntities(firstMatch(html, /<a[^>]+class="retry"[^>]+href="([^"]+)"/i))
    }
  };
}

function extractGoogleDriveFileId(url) {
  if (!url) throw new Error('Google Drive URL is required');
  const parsed = new URL(url);
  const idFromQuery = parsed.searchParams.get('id');
  if (idFromQuery) return idFromQuery;

  const match = parsed.pathname.match(/\/file\/d\/([^/]+)/) || parsed.pathname.match(/\/open\/([^/]+)/);
  if (match) return match[1];
  throw new Error('Could not extract Google Drive file ID');
}

async function gdrive(url) {
  const fileId = extractGoogleDriveFileId(url);
  const warningUrl = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;

  const res = await fetch(warningUrl, {
    headers: {
      'user-agent': 'Mozilla/5.0',
      'accept-language': 'en-US,en;q=0.9'
    },
    redirect: 'follow'
  });

  const finalUrl = res.url;
  const contentType = res.headers.get('content-type') || '';

  if (!res.ok) throw new Error(`Google Drive request failed: ${res.status}`);

  if (!contentType.includes('text/html')) {
    return {
      provider: 'gdrive',
      fileId,
      url,
      filename: null,
      size: null,
      directUrl: finalUrl,
      requiresConfirm: false,
      raw: {
        contentType,
        warningUrl
      }
    };
  }

  const html = await res.text();
  const formAction = decodeHtmlEntities(firstMatch(html, /<form[^>]+id="download-form"[^>]+action="([^"]+)"/i));
  const confirm = firstMatch(html, /name="confirm" value="([^"]+)"/i);
  const uuid = firstMatch(html, /name="uuid" value="([^"]+)"/i);
  const filename = decodeHtmlEntities(firstMatch(html, /<span class="uc-name-size"><a[^>]*>([^<]+)<\/a>/i));
  const size = decodeHtmlEntities(firstMatch(html, /<span class="uc-name-size"><a[^>]*>[^<]+<\/a> \(([^)]+)\)/i));

  if (!formAction || !confirm) throw new Error('Google Drive confirmation form not found');

  const actionUrl = new URL(formAction, finalUrl);
  actionUrl.searchParams.set('id', fileId);
  actionUrl.searchParams.set('export', 'download');
  actionUrl.searchParams.set('confirm', confirm);
  if (uuid) actionUrl.searchParams.set('uuid', uuid);

  return {
    provider: 'gdrive',
    fileId,
    url,
    filename: filename || null,
    size: size || null,
    directUrl: actionUrl.toString(),
    requiresConfirm: true,
    raw: {
      warningUrl,
      finalUrl,
      confirm,
      uuid: uuid || null,
      contentType
    }
  };
}


async function html2image(html, css = "") {
  try {
    const response = await axios.post(
      "https://htmlcsstoimage.com/demo_run",
      {
        html,
        css,
        console_mode: "",
        url: "",
        selector: "",
        ms_delay: "",
        render_when_ready: "false",
        viewport_height: "",
        viewport_width: "",
        google_fonts: "",
        device_scale: "",
      },
      {
        headers: {
          cookie: "_ga=GA1.2.535741333.1711473772",
          "x-csrf-token": "pO7JhtS8osD491DfzpbVYXzThWKZjPoXXFBi69aJnlFRHIO9UGP7Gj9Y93xItqiCHzisYobEoWqcFqZqGVJsow",
        },
      }
    )

    return response.data.url ? response.data.url : null
  } catch (error) {
    return null
  }
}

async function getBuffer(url, options) {
	try {
		options ? options : {}
		const res = await axios({
			method: "get",
			url,
			headers: {
				'DNT': 1,
				'Upgrade-Insecure-Request': 1
			},
			...options,
			responseType: 'arraybuffer'
		})
		return res.data
	} catch (err) {
		return err
	}
}

async function githubstalk(user) {
    return new Promise((resolve, reject) => {
        axios.get('https://api.github.com/users/'+user)
        .then(({ data }) => {
            let info = {
                username: data.login,
                nickname: data.name,
                bio: data.bio,
                id: data.id,
                nodeId: data.node_id,
                profile_pic: data.avatar_url,
                url: data.html_url,
                type: data.type,
                admin: data.site_admin,
                company: data.company,
                blog: data.blog,
                location: data.location,
                email: data.email,
                public_repo: data.public_repos,
                public_gists: data.public_gists,
                followers: data.followers,
                following: data.following,
                ceated_at: data.created_at,
                updated_at: data.updated_at
            }
            resolve(info)
        })
    })
}


const models = {
  "Gemma": 1,
  "gpt-3.5-turbo": 5,
  "Llama-2-int8": 18,
  "Llama-2-fp16": 14,
  "Mistral": 21,
  "Gemini-Pro": 23,
  "Llama-2-awq": 26,
  "OpenHermes": 27,
  "Zephyr": 31,
  "Kord": 31
}

const chatWithAi = async (prompt, modelName = "openai") => {
  if (prompt === "list") {
    const prov = chatbotProvider()
    return prov ? prov.name + " (" + prov.model + ")" : "no AI key set in config"
  }
  return providerChat([
    { role: "system", content: CHATBOT_SYSTEM },
    { role: "user", content: prompt },
  ])
}

async function gemini(prompt) {
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-pro:generateContent?key=${geminiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }]
    })
  })

  const data = await response.json()
  return data.candidates?.[0]?.content?.parts?.[0]?.text || "No response"
}

async function chatgpt(prompt) {
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${openaikey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: "gpt-3.5-turbo",
      messages: [{ role: "user", content: prompt }]
    })
  })

  const data = await response.json()
  return data.choices?.[0]?.message?.content || "No response"
}

function isUrl(url) {
    if (typeof url !== 'string') return false
    return !!url.match(/https?:\/\/(www\.)?[-a-zA-Z0-9@:%._+~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b([-a-zA-Z0-9()@:%_+.~#?&/=]*)/gi)
}

async function getGroupAdmins (participants) {
    let admins = []
    for (let i of participants) {
        i.admin === "superadmin" ? admins.push(i.id) : i.admin === "admin" ? admins.push(i.id) : ''
    }
    return admins || []
}

async function getTime (format, date) {
	if (date) {
		return moment(date).locale('id').format(format)
	} else {
		return moment.tz(global.settings.TIME_ZONE).locale('id').format(format)
	}
}

async function fetchJson (url, options) {
    try {
        options ? options : {}
        const res = await axios({
            method: 'GET',
            url: url,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0 Win64 x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/95.0.4638.69 Safari/537.36'
            },
            ...options
        })
        return res.data
    } catch (err) {
        return err
    }
}

async function duckduckgo(query) {
  try {
    const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`
    const { data } = await axios.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0 Win64 x64)',
      }
    })

    const $ = cheerio.load(data)
    const results = []

    $('.result__body').each((i, el) => {
      const title = $(el).find('.result__title a').text().trim()
      const link = $(el).find('.result__title a').attr('href')
      const description = $(el).find('.result__snippet').text().trim()

      if (title && link) {
        results.push({ title, link, description })
      }
    })

    return results
  } catch (err) {
    console.error('Error scraping DuckDuckGo:', err.message)
    return []
  }
}

async function searchBing(query) {
  const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}`
  const { data } = await axios.get(url, {
    headers: { 'User-Agent': 'Mozilla/5.0' }
  })

  const $ = cheerio.load(data)
  const results = []

  $('li.b_algo').each((i, el) => {
    const title = $(el).find('h2 a').text()
    const link = $(el).find('h2 a').attr('href')
    const description = $(el).find('.b_caption p').text()
    if (title && link) results.push({ title, link, description })
  })

  return results
}

async function searchYahoo(query) {
  const url = `https://search.yahoo.com/search?p=${encodeURIComponent(query)}`
  const { data } = await axios.get(url, {
    headers: { 'User-Agent': 'Mozilla/5.0' }
  })

  const $ = cheerio.load(data)
  const results = []

  $('div#web ol li').each((i, el) => {
    const title = $(el).find('h3.title a').text()
    const link = $(el).find('h3.title a').attr('href')
    const description = $(el).find('div.compText p').text()
    if (title && link) results.push({ title, link, description })
  })

  return results
}



async function wallpaper(title, page = '1') {
    return new Promise((resolve, reject) => {
        axios.get(`https://www.besthdwallpaper.com/search?CurrentPage=${page}&q=${title}`)
        .then(({ data }) => {
            let $ = cheerio.load(data)
            let hasil = []
            $('div.grid-item').each(function (a, b) {
                hasil.push({
                    title: $(b).find('div.info > a > h3').text(),
                    type: $(b).find('div.info > a:nth-child(2)').text(),
                    source: 'https://www.besthdwallpaper.com/'+$(b).find('div > a:nth-child(3)').attr('href'),
                    image: [$(b).find('picture > img').attr('data-src') || $(b).find('picture > img').attr('src'), $(b).find('picture > source:nth-child(1)').attr('srcset'), $(b).find('picture > source:nth-child(2)').attr('srcset')]
                })
            })
            resolve(hasil)
        })
    })
}

async function quotesAnime() {
    return new Promise((resolve, reject) => {
        const page = Math.floor(Math.random() * 184)
        axios.get('https://otakotaku.com/quote/feed/'+page)
        .then(({ data }) => {
            const $ = cheerio.load(data)
            const hasil = []
            $('div.kotodama-list').each(function(l, h) {
                hasil.push({
                    link: $(h).find('a').attr('href'),
                    gambar: $(h).find('img').attr('data-src'),
                    karakter: $(h).find('div.char-name').text().trim(),
                    anime: $(h).find('div.anime-title').text().trim(),
                    episode: $(h).find('div.meta').text(),
                    up_at: $(h).find('small.meta').text(),
                    quotes: $(h).find('div.quote').text().trim()
                })
            })
            resolve(hasil)
        }).catch(reject)
    })
}

async function npmstalk(packageName) {
  let stalk = await axios.get("https://registry.npmjs.org/"+packageName)
  let versions = stalk.data.versions
  let allver = Object.keys(versions)
  let verLatest = allver[allver.length-1]
  let verPublish = allver[0]
  let packageLatest = versions[verLatest]
  return {
    name: packageName,
    versionLatest: verLatest,
    versionPublish: verPublish,
    versionUpdate: allver.length,
    latestDependencies: Object.keys(packageLatest.dependencies).length,
    publishDependencies: Object.keys(versions[verPublish].dependencies).length,
    publishTime: stalk.data.time.created,
    latestPublishTime: stalk.data.time[verLatest]
  }
}

async function getLatestAnime() {
	return new Promise((resolve, reject) => {
		axios.get('https://www.mynimeku.com/').then(({ data }) => {
			let $ = cheerio.load(data)
			let result = []
			$('div.flexbox-item > a').each(function(i, e) {
				let title = $(e).attr('title')
				let link = $(e).attr('href')
				let status = $(e).find('div.flexbox-status').text()
				let thumb = $(e).find('div.flexbox-thumb > img').attr('data-src')
				let episode = $(e).find('div.flexbox-episode > span.eps').text().split(' ')[1]
				let type = $(e).find('div.flexbox-type').text()
				result.push({ title, status, episode, type, thumb, link })
			})
			resolve(result)
		}).catch(reject)
	})
}

async function getLatestKomik() {
	return new Promise((resolve, reject) => {
		axios.get('https://www.mynimeku.com/').then(({ data }) => {
			let $ = cheerio.load(data)
			let result = []
			$('div.flexbox4-item').each(function(i, e) {
				let title = $(e).find('a').attr('title')
				let link = $(e).find('a').attr('href')
				let thumb = $(e).find('div.flexbox4-thumb > img').attr('data-src')
				let type = $(e).find('div.flexbox4-type').text()
				let status = $(e).find('div.flexbox-status').text()
				let chapter = $(e).find('ul.chapter > li').text().split(' ')[1]
				result.push({ title, status, chapter, type, thumb, link })
			})
		}).catch(reject)
	})
}

async function AnimeDl(url) {
	return new Promise((resolve, reject) => {
		axios.get(url).then(({ data }) => {
			let $ = cheerio.load(data)
			let title = $('title').text()
			let thumb = $('meta[property="og:image"]').attr('content')
			let url = $('#linklist').find('a').attr('href')
			resolve({ title, thumb, url })
		}).catch(reject)
	})
}

async function KomikDl(url) {
	return new Promise((resolve, reject) => {
		axios.get(url).then(({ data }) => {
			let $ = cheerio.load(data)
			let title = $('title').text().replace('Bahasa Indonesia - MyNimeku', '').trim()
			let result = []
			$('div.reader-area > p > img').each(function () {
				result.push($(this).attr('src'))
			})
			resolve({ title, result })
		}).catch(reject)
	})
}

async function secondsToHms(seconds) {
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

function generateToken(secretKey) {
    const timestamp = Date.now().toString()
    const hmac = crypto.createHmac('sha256', secretKey)
    hmac.update(timestamp)
    const token = hmac.digest('hex')

    return {
        "x-timestamp": timestamp,
        "x-token": token
    }
}

async function talkNote(filePath) {
    try {
        if (!fs.existsSync(filePath)) {
            console.error(`File not found: ${filePath}`)
            return
        }
        const buffer = fs.readFileSync(filePath)
        const fileSizeInBytes = buffer.length
        const maxSize = 5 * 1024 * 1024 // 5MB

        const form = new FormData()
        form.append('file', buffer, {
            filename: path.basename(filePath),
            contentType: 'audio/mpeg'
        })

        const tokenData = generateToken('w0erw90wr3rnhwoi3rwe98sdfihqio432033we8rhoeiw')
        const headers = {
            ...form.getHeaders(),
            'x-timestamp': tokenData['x-timestamp'],
            'x-token': tokenData['x-token'],
            "authority": "api.talknotes.io",
            "method": "POST",
            "path": "/tools/converter",
            "scheme": "https",
            "accept": "*/*",
            "accept-encoding": "gzip, deflate, br",
            "accept-language": "id-ID,idq=0.9,en-USq=0.8,enq=0.7",
            "origin": "https://talknotes.io",
            "referer": "https://talknotes.io/",
            "sec-ch-ua": "\"Not A(Brand\"v=\"8\", \"Chromium\"v=\"132\"",
            "sec-ch-ua-mobile": "?1",
            "sec-ch-ua-platform": "\"Android\"",
            "sec-fetch-dest": "empty",
            "sec-fetch-mode": "cors",
            "sec-fetch-site": "same-site",
            "user-agent": "Mozilla/5.0 (Linux Android 10 K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Mobile Safari/537.36"
        }

        const response = await axios.post('https://api.talknotes.io/tools/converter', form, { headers })
        
        return response.data
    } catch (error) {
        console.error("An error occurred:", error.message)
        if (error.response) {
            console.error("Response status:", error.response.status)
            console.error("Response data:", error.response.data)
        }
    }
}



const { cleanapisChat } = (function () {
const fs = require('fs')
const path = require('path')
const dotenv = require('dotenv')
const fetch = require('node-fetch')

async function cleanapisChat(messages) {
  let key = process.env.CLEANAPIS_API_KEY
  if (!key) {
    const secretPath = path.join(__dirname, '..', '.cleanapis.env')
    if (fs.existsSync(secretPath)) key = dotenv.parse(fs.readFileSync(secretPath)).CLEANAPIS_API_KEY
  }
  if (!key) throw new Error('Clean APIs fallback is not configured')
  const response = await fetch('https://cleanapis.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0 KordBot/1.0',
    },
    body: JSON.stringify({
      model: process.env.CLEANAPIS_MODEL || 'gemma-2-2b',
      messages,
      max_tokens: 2048,
    }),
    signal: AbortSignal.timeout(30000),
  })
  if (!response.ok) {
    const error = new Error(`Clean APIs returned HTTP ${response.status}`)
    error.statusCode = response.status
    throw error
  }
  const result = await response.json()
  const content = result?.choices?.[0]?.message?.content
  if (typeof content !== 'string' || !content.trim()) throw new Error('Empty response from Clean APIs')
  return content
}
return { cleanapisChat }
})()

const CHATBOT_SYSTEM = "You are Kord, a WhatsApp bot. Keep replies short and helpful."

function chatbotProvider() {
  const cfg = config()
  const key = cfg.CHATBOT_APIKEY || process.env.CHATBOT_APIKEY || cfg.OPENAI_API_KEY || cfg.GEMINI_API_KEY || cfg.GEMINI_APIKEY || ""
  if (!key) return null
  const model = cfg.CHATBOT_MODEL || process.env.CHATBOT_MODEL || ""
  if (key.startsWith("AIza") || key.startsWith("AQ.")) return { name: "gemini", key, base: "https://generativelanguage.googleapis.com/v1beta/openai", model: model || "gemini-flash-lite-latest" }
  return { name: "openai", key, base: "https://api.openai.com/v1", model: model || "gpt-4o-mini" }
}

async function providerChat(messages, maxTokens = 800) {
  const prov = chatbotProvider()
  if (!prov) throw new Error("No AI key set. Add CHATBOT_APIKEY in config.")
  const models = prov.name === "gemini" ? [...new Set([prov.model, "gemini-flash-lite-latest", "gemini-3.1-flash-lite", "gemini-flash-latest"])] : [prov.model]
  let r
  for (const model of models) {
    r = await fetch(prov.base + "/chat/completions", {
      method: "POST",
      headers: { "Authorization": "Bearer " + prov.key, "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages, max_tokens: maxTokens }),
      signal: AbortSignal.timeout(30000),
    })
    if (r.status !== 404 && r.status !== 429) break
    await r.text().catch(() => {})
  }
  const t = await r.text()
  let j
  try { j = JSON.parse(t) } catch { throw new Error(prov.name + " HTTP " + r.status + ": " + t.slice(0, 200)) }
  if (!r.ok) { const e = new Error(j?.error?.message || (prov.name + " HTTP " + r.status)); e.statusCode = r.status; throw e }
  const content = j?.choices?.[0]?.message?.content
  if (!content) throw new Error("Empty response from " + prov.name)
  return typeof content === "string" ? content : JSON.stringify(content)
}

const chatHistories = new Map()

function stripThoughts(text) {
  return String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
}

async function chatbotResponse(message, chatId, m, sock, store) {
  try {
    if (!chatHistories.has(chatId)) chatHistories.set(chatId, []);
    const history = chatHistories.get(chatId);

    history.push({ role: 'user', content: message });

    const contextMessages = [
      { role: 'system', content: CHATBOT_SYSTEM },
      ...history.slice(-10)
    ];

    const raw = await providerChat(contextMessages)

    if (!raw) throw new Error('Empty response from agent');

    const output = stripThoughts(raw);
    history.push({ role: 'assistant', content: output });
    chatHistories.set(chatId, history.slice(-10));

    const [messagePart, rawEvalPart] = output.split('$$');
    const evalPart = rawEvalPart?.replace(/^```[\w]*\n?/, '').replace(/```$/, '').trim();

    if (evalPart) {
      try {
        await eval(`(async () => { ${evalPart.trim()} })()`);
      } catch (e) {
        console.error('eval error:', e);
      }
    }

    return messagePart;

  } catch (e) {
    console.error('Chatbot Error:', e?.message || e);

    if (e?.statusCode === 429 || /429|rate limit/i.test(e?.message || '')) throw new Error('Rate limit exceeded - wait a moment');
    if (e?.statusCode === 422) throw new Error(`Validation error: ${e.message}`);
    if (e?.statusCode >= 500 || /5\d\d|server/i.test(e?.message || '')) throw new Error('Server error - try later');
    throw new Error(e?.message || 'Failed to get AI response');
  }
}

function clearChatHistory(chatId) {
  chatHistories.delete(chatId)
  return true
}

async function getAIStatus() {
  const prov = chatbotProvider()
  if (!prov) return { status: "no-key", provider: null, model: null, activeSessions: chatHistories.size, timestamp: Date.now() }
  return { status: "online", provider: prov.name, model: prov.model, activeSessions: chatHistories.size, timestamp: Date.now() }
}


async function veo3(q, r) {
  try {
    const ii = await axios.get(`https://www.itzky.xyz/api/ai/veo3/start?prompt=${encodeURIComponent(q)}`)
    if (!ii.data.jobId) return "API error: no jobId"

    const jobId = ii.data.jobId
    let status = "pending"
    let result = null

    while (status === "pending") {
      const res = await axios.get(`https://www.itzky.xyz/api/ai/veo3/status?jobId=${jobId}`)
      if (!res.data) throw new Error("No data in status response")
      status = res.data.status
      result = res.data
      if (status === "pending") {
        await new Promise(resolve => setTimeout(resolve, 1000))
      }
    }
    return result
  } catch (er) {
    console.error("veo3 error: ", er)
    return er
  }
}


async function imgWlp(query) {
  try {
    const response = await axios.get(`https://wallpapers.com/search/${encodeURIComponent(query)}`, {
      timeout: 10000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    });

    const html = typeof response.data === 'string'
      ? response.data
      : JSON.stringify(response.data);

    const $ = cheerio.load(html);
    const imageUrls = [];

    $('img[data-item]').each((i, el) => {
      const $el = $(el);
      let url = $el.attr('data-src');

      if (url) {
        if (url.startsWith('/')) {
          url = 'https://wallpapers.com' + url;
        }

        const $picture = $el.closest('picture');
        if ($picture.length) {
          const webpSrc = $picture.find('source[type="image/webp"]').first().attr('data-srcset');
          if (webpSrc) {
            const webpUrl = webpSrc.startsWith('/')
              ? 'https://wallpapers.com' + webpSrc
              : webpSrc;
            imageUrls.push(webpUrl);
            return;
          }
        }

        imageUrls.push(url);
      }
    });

    const filteredUrls = imageUrls.filter(url =>
      url &&
      !url.includes('fav-icon') &&
      !url.includes('sprite.svg') &&
      !url.includes('sns.jpg') &&
      !url.includes('Logo') &&
      (url.includes('.jpg') || url.includes('.webp') || url.includes('.png'))
    );

    return [...new Set(filteredUrls)];

  } catch (error) {
    return { error: error.message, code: error.code };
  }
}


const { needsLocalSticker, quoteImage, quoteReplySticker, escapeMarkup, BODY_SIZE, WIDTH } = (function () {
const sharp = require('sharp')
const axios = require('axios')

const WIDTH = 1200
const BODY_SIZE = 40
const MAX_HEIGHT = 16000
const FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'

function needsLocalSticker(text) {
  const combined = text || ''
  const lines = combined.split(/\r?\n/).reduce((sum, line) => sum + Math.max(1, Math.ceil(Array.from(line).length / 32)), 0)
  return combined.length > 160 || lines > 4
}

function escapeMarkup(text) {
  return String(text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}

async function textLayer(text, size, color, width, bold = false) {
  const markup = `<span foreground="${color}"${bold ? ' weight="bold"' : ''}>${escapeMarkup(text)}</span>`
  return sharp({ text: { text: markup, font: `DejaVu Sans ${size}`, fontfile: FONT, width, dpi: 72, rgba: true, wrap: 'word-char', spacing: 8 } }).png().toBuffer({ resolveWithObject: true })
}

async function avatarLayer(url) {
  if (!url) return undefined
  try {
    const parsed = new URL(url)
    const allowed = ['whatsapp.net', 'whatsapp.com', 'fbcdn.net'].some(host => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`)) || ['files.catbox.moe', 'cdn.kordai.tech'].includes(parsed.hostname)
    if (!allowed || parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return undefined
    const response = await axios.get(url, { responseType: 'arraybuffer', timeout: 4000, maxContentLength: 2 * 1024 * 1024, maxRedirects: 0 })
    const mask = Buffer.from('<svg width="96" height="96"><circle cx="48" cy="48" r="48" fill="white"/></svg>')
    return await sharp(Buffer.from(response.data), { limitInputPixels: 2048 * 2048 }).rotate().resize(96, 96, { fit: 'cover' }).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer()
  } catch {
    return undefined
  }
}

async function renderQuote({ text, name, avatar, backgroundColor = '#1f272a', replyMessage }, compact = false) {
  if (typeof text !== 'string' || !text.trim() || text.length > 4096) throw new Error('Quote text must contain 1–4096 characters.')
  if (replyMessage && (typeof replyMessage.text !== 'string' || !replyMessage.text.trim() || replyMessage.text.length > 4096)) throw new Error('Original reply text must contain 1–4096 characters.')
  if (!/^#[0-9a-f]{6}$/i.test(backgroundColor)) throw new Error('Invalid quote background color.')
  const allText = [text, replyMessage?.text].filter(Boolean).join('\n')
  if (allText.split(/\r?\n/).length > 120) throw new Error('This quote has too many line breaks for one readable image. Remove some line breaks and try again.')
  const rgb = [1, 3, 5].map(offset => parseInt(backgroundColor.slice(offset, offset + 2), 16))
  const light = rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114 > 160
  const foreground = light ? '#172027' : '#f5f7f8'
  const accent = light ? '#087f78' : '#66dfce'
  const outside = light ? '#edf1f3' : '#101719'
  const replyFill = light ? '#e4f1ef' : '#263d3b'
  const width = compact ? 512 : WIDTH
  const cardX = compact ? 64 : 152
  const edge = compact ? 12 : 32
  const inset = compact ? 20 : 40
  const cardWidth = width - cardX - edge, contentX = cardX + inset, contentWidth = cardWidth - inset * 2
  const replyInset = compact ? 20 : 28
  const replyPadding = compact ? 16 : 26
  const avatarSize = compact ? 48 : 96
  const avatarLeft = compact ? 8 : 32
  const avatarTop = compact ? 28 : 52
  const avatarX = avatarLeft + avatarSize / 2, avatarY = avatarTop + avatarSize / 2
  const layers = [], shapes = []
  let y = compact ? 40 : 76
  async function place(value, size, color, width, left, bold = false) {
    const layer = await textLayer(value, size, color, width, bold)
    if (layer.info.height > MAX_HEIGHT) throw new Error('This quote is too tall for one readable image.')
    layers.push({ input: layer.data, left, top: y })
    y += layer.info.height
  }
  await place(String(name || 'User').slice(0, 128), compact ? 30 : 34, accent, contentWidth, contentX, true)
  y += compact ? 16 : 26
  if (replyMessage) {
    const top = y
    y += replyPadding
    await place(String(replyMessage.name || 'User').slice(0, 128), compact ? 26 : 30, accent, contentWidth - replyInset * 2, contentX + replyInset, true)
    y += compact ? 12 : 16
    await place(replyMessage.text, compact ? 38 : 34, foreground, contentWidth - replyInset * 2, contentX + replyInset)
    y += replyPadding
    shapes.push(`<rect x="${contentX}" y="${top}" width="${contentWidth}" height="${y - top}" rx="${compact ? 12 : 16}" fill="${replyFill}"/><rect x="${contentX}" y="${top + 10}" width="${compact ? 4 : 6}" height="${y - top - 20}" rx="3" fill="${accent}"/>`)
    y += compact ? 18 : 30
  }
  await place(text, compact ? 48 : BODY_SIZE, foreground, contentWidth, contentX)
  const height = Math.max(compact ? 160 : 240, y + (compact ? 40 : 76))
  if (height > MAX_HEIGHT) throw new Error('This quote is too tall for one readable image. Remove some line breaks and try again.')
  const frame = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${compact ? '' : `<rect width="${width}" height="${height}" fill="${outside}"/>`}<rect x="${cardX}" y="${edge}" width="${cardWidth}" height="${height - edge * 2}" rx="${compact ? 20 : 28}" fill="${backgroundColor}"/>${shapes.join('')}<circle cx="${avatarX}" cy="${avatarY}" r="${avatarSize / 2}" fill="${accent}"/></svg>`)
  const photo = await avatarLayer(avatar)
  if (photo) layers.push({ input: compact ? await sharp(photo).resize(avatarSize, avatarSize).png().toBuffer() : photo, left: avatarLeft, top: avatarTop })
  else {
    const initial = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(String(name || 'User'))[Symbol.iterator]().next().value?.segment || 'U'
    const initialLayer = await textLayer(initial, compact ? 24 : 38, outside, compact ? 44 : 80, true)
    layers.push({ input: initialLayer.data, left: Math.max(avatarLeft, avatarX - Math.floor(initialLayer.info.width / 2)), top: Math.max(avatarTop, avatarY - Math.floor(initialLayer.info.height / 2)) })
  }
  const rendered = sharp(frame).composite(layers)
  return compact ? rendered.png().toBuffer() : rendered.jpeg({ quality: 94, chromaSubsampling: '4:4:4' }).toBuffer()
}

function quoteImage(args) {
  return renderQuote(args)
}

async function quoteReplySticker(args) {
  try {
    const png = await renderQuote(args, true)
    return await sharp(png).trim().resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ quality: 94, alphaQuality: 100, effort: 4 }).toBuffer()
  } catch (error) {
    if (/too tall|too many line breaks/.test(error.message)) throw new Error('This quote has too much text for a sticker. Use q image or q r image.')
    throw error
  }
}
return { needsLocalSticker, quoteImage, quoteReplySticker, escapeMarkup, BODY_SIZE, WIDTH }
})()

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

function decodeEntities(s) {
    if (!s) return s
    return s
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#0?39;|&apos;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
        .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
        .trim()
}

function isPrivateHost(host) {
    host = host.toLowerCase()
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return true
    const m = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/)
    if (!m) return host.includes(':') // bare ipv6, skip
    const [a, b] = [Number(m[1]), Number(m[2])]
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) || (a === 169 && b === 254)
}

async function fetchBytes(url, maxBytes, timeoutMs) {
    const res = await fetch(url, {
        headers: { 'user-agent': UA, accept: '*/*' },
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) throw new Error(`http ${res.status}`)
    if (!res.body?.getReader) {
        const buf = Buffer.from(await res.arrayBuffer())
        return { bytes: buf.subarray(0, maxBytes), contentType: res.headers.get('content-type') || '' }
    }
    const reader = res.body.getReader()
    const chunks = []
    let total = 0
    for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        chunks.push(value)
        total += value.length
        if (total >= maxBytes) {
            reader.cancel().catch(() => {})
            break
        }
    }
    return { bytes: Buffer.concat(chunks).subarray(0, maxBytes), contentType: res.headers.get('content-type') || '' }
}

function metaContent(html, attr, name) {
    const re = new RegExp(`<meta[^>]+${attr}=["']${name}["'][^>]*>`, 'i')
    const tag = html.match(re)?.[0]
    if (!tag) return undefined
    return decodeEntities(tag.match(/content=["']([^"']*)["']/i)?.[1])
}

async function thumbFields(imageUrl, timeoutMs) {
    const { bytes, contentType } = await fetchBytes(imageUrl, 2 * 1024 * 1024, timeoutMs)
    if (!contentType.startsWith('image/') && bytes.length < 100) return undefined
    try {
        const sharp = require('sharp')
        const { data, info } = await sharp(bytes)
            .resize(320, 320, { fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 70 })
            .toBuffer({ resolveWithObject: true })
        return { bytes: data, width: info.width, height: info.height }
    } catch {
        return bytes.length <= 60 * 1024 ? { bytes } : undefined
    }
}

function linkPreview() {
    return {
        async fetch({ url, matchedText, logger }) {
            if (isPrivateHost(url.hostname)) return null
            const minimal = { matchedText, title: url.hostname, previewType: 0 }
            let html
            try {
                const { bytes } = await fetchBytes(url.toString(), 512 * 1024, 8000)
                html = bytes.toString('utf8')
            } catch (e) {
                logger?.warn('link preview html fetch failed', { url: url.toString(), message: e.message })
                return minimal
            }
            const head = html.split(/<\/head\s*>/i)[0]
            const title = metaContent(head, 'property', 'og:title') ||
                metaContent(head, 'name', 'twitter:title') ||
                decodeEntities(head.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1])
            const description = metaContent(head, 'property', 'og:description') ||
                metaContent(head, 'name', 'twitter:description') ||
                metaContent(head, 'name', 'description')
            const image = metaContent(head, 'property', 'og:image:secure_url') ||
                metaContent(head, 'property', 'og:image') ||
                metaContent(head, 'name', 'twitter:image')
            const hasVideo = !!metaContent(head, 'property', 'og:video')

            let thumbnail
            if (image) {
                try {
                    thumbnail = await thumbFields(new URL(image, url).toString(), 8000)
                } catch (e) {
                    logger?.warn('link preview thumbnail fetch failed', { url: image, message: e.message })
                }
            }
            return {
                matchedText,
                title: title || url.hostname,
                ...(description ? { description } : {}),
                previewType: thumbnail ? 5 : hasVideo ? 1 : 0,
                ...(thumbnail ? { thumbnail } : {}),
            }
        },
    }
}


module.exports = { ytaudio,
  ytvideo,
  ytdetails,
  screenshot,
  screenshotDims,
  kordUpscaleBuffer,
  kordFetch,
  kordGet,
  KORD_API,
  KORD_API_FALLBACK,
  mediaFire,
  isUrl,
  wallpaper,
  getGroupAdmins,
  getBuffer,
  fetchJson,
  html2image,
  npmstalk,
  getLatestAnime,
  getLatestKomik,
  AnimeDl,
  KomikDl,
  talkNote,
  quotesAnime,
  secondsToHms,
  githubstalk,
  tt,
  insta,
  xdl,
  fb,
  ss,
  duckduckgo,
  searchBing,
  searchYahoo,
  elevenlabs,
  textMaker,
  remini,
  upscaleImage,
  chatWithAi,
  chatgpt,
  gemini,
  chatbotResponse, linkPreview,
  clearChatHistory,
  getAIStatus,
  gdrive,
  imgWlp,
  youtubeDownload,
  youtubeId,
  resolveYoutubeInput,
  parseYoutubeQuality,
  cleanapisChat,
  needsLocalSticker,
  quoteImage,
  quoteReplySticker,
  escapeMarkup,
  BODY_SIZE,
  WIDTH
  }