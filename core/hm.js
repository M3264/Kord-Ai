const crypto = require("crypto")



function extractYouTubeId(input) {
  if (!input) return null;
  const patterns = [
    /youtube\.com\/watch\?v=([\w-]{11})/,
    /youtube\.com\/shorts\/([\w-]{11})/,
    /youtube\.com\/embed\/([\w-]{11})/,
    /youtu\.be\/([\w-]{11})/
  ];

  for (const pattern of patterns) {
    const match = input.match(pattern);
    if (match) return match[1];
  }

  return /^[\w-]{11}$/.test(input) ? input : null;
}

function decryptSaveTubePayload(enc) {
  const secretKey = 'C5D58EF67A7584E4A29F6C35BBC4EB12';
  const raw = Buffer.from(enc, 'base64');
  const iv = raw.subarray(0, 16);
  const body = raw.subarray(16);
  const key = Buffer.from(secretKey.match(/.{1,2}/g).join(''), 'hex');
  const decipher = crypto.createDecipheriv('aes-128-cbc', key, iv);
  const decrypted = Buffer.concat([decipher.update(body), decipher.final()]);
  return JSON.parse(decrypted.toString('utf8'));
}

async function postJson(url, payload, headers = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      accept: '*/*',
      'content-type': 'application/json',
      origin: 'https://yt.savetube.me',
      referer: 'https://yt.savetube.me/',
      'user-agent': 'Mozilla/5.0',
      ...headers
    },
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${url}`);
  }

  return res.json();
}

async function getJson(url, headers = {}) {
  const res = await fetch(url, {
    headers: {
      accept: '*/*',
      'user-agent': 'Mozilla/5.0',
      ...headers
    }
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${url}`);
  }

  return res.json();
}

async function get_ytmp3(youtubeUrl) {
  const id = extractYouTubeId(youtubeUrl);
  if (!id) throw new Error('Invalid YouTube URL');

  const canonicalUrl = `https://www.youtube.com/watch?v=${id}`;
  const failures = [];

  try {
    const cdnInfo = await getJson('https://media.savetube.vip/api/random-cdn');
    const cdnHost = cdnInfo.cdn;
    if (!cdnHost) throw new Error('Missing CDN host');

    const info = await postJson(
      `https://${cdnHost}/v2/info`,
      { url: canonicalUrl },
      { origin: 'https://mp3juice3.ninja', referer: 'https://mp3juice3.ninja/' }
    );
    const meta = decryptSaveTubePayload(info.data);

    const download = await postJson(
      `https://${cdnHost}/download`,
      { downloadType: 'audio', quality: 128, key: meta.key },
      { origin: 'https://mp3juice3.ninja', referer: 'https://mp3juice3.ninja/' }
    );

    const direct = download?.data?.downloadUrl;
    if (!direct) throw new Error('Missing direct download URL');

    return {
      provider: 'savetube',
      id,
      title: meta.title,
      thumbnail: meta.thumbnail || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      downloadUrl: direct
    };
  } catch (error) {
    failures.push(`savetube: ${error.message}`);
  }

  try {
    const cnvHeaders = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Origin: 'https://cnvmp3.com',
      Referer: 'https://cnvmp3.com/v54',
      'User-Agent': 'Mozilla/5.0'
    };

    const metaRes = await fetch('https://cnvmp3.com/get_video_data.php', {
      method: 'POST',
      headers: cnvHeaders,
      body: JSON.stringify({ url: canonicalUrl, token: '1234' })
    });

    if (!metaRes.ok) throw new Error(`meta failed: HTTP ${metaRes.status}`);
    const metaJson = await metaRes.json();
    if (!metaJson.success || !metaJson.title) throw new Error(metaJson.error || 'missing title');

    const dlRes = await fetch('https://cnvmp3.com/download_video_ucep.php', {
      method: 'POST',
      headers: cnvHeaders,
      body: JSON.stringify({
        url: canonicalUrl,
        quality: 4,
        title: metaJson.title,
        formatValue: 1
      })
    });

    if (!dlRes.ok) throw new Error(`download failed: HTTP ${dlRes.status}`);
    const dlJson = await dlRes.json();
    if (!dlJson.success || !dlJson.download_link) throw new Error(dlJson.error || 'missing download link');

    return {
      provider: 'cnvmp3',
      id,
      title: metaJson.title,
      thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      downloadUrl: dlJson.download_link
    };
  } catch (error) {
    failures.push(`cnvmp3: ${error.message}`);
  }

  try {
    const apiKey = 'dfcb6d76f2f6a9894gjkege8a4ab232222';
    const start = await fetch(
      `https://p.savenow.to/ajax/download.php?copyright=0&format=mp3&url=${encodeURIComponent(canonicalUrl)}&api=${apiKey}`,
      {
        headers: {
          accept: '*/*',
          referer: 'https://ytmp3.so/',
          'referrer-policy': 'strict-origin-when-cross-origin',
          'user-agent': 'Mozilla/5.0'
        }
      }
    );

    if (!start.ok) throw new Error(`init failed: HTTP ${start.status}`);

    const startJson = await start.json();
    if (!startJson.success) throw new Error('provider returned unsuccessful init');

    if (startJson.downloadUrl || startJson.download_url) {
      return {
        provider: 'savenow',
        id,
        title: startJson.title,
        thumbnail: startJson.info?.image || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
        downloadUrl: startJson.downloadUrl || startJson.download_url
      };
    }

    if (!startJson.id) throw new Error('missing conversion id');

    const progressCandidates = [
      `https://p.savenow.to/ajax/progress.php?id=${encodeURIComponent(startJson.id)}`,
      `https://p.savenow.to/progress.php?id=${encodeURIComponent(startJson.id)}`
    ];

    for (const progressUrl of progressCandidates) {
      for (let i = 0; i < 20; i++) {
        const poll = await fetch(progressUrl, {
          headers: {
            accept: '*/*',
            referer: 'https://ytmp3.so/',
            'referrer-policy': 'strict-origin-when-cross-origin',
            'user-agent': 'Mozilla/5.0'
          }
        });

        if (!poll.ok) break;

        const text = await poll.text();
        let pollJson;
        try {
          pollJson = JSON.parse(text);
        } catch {
          break;
        }

        const direct = pollJson.downloadUrl || pollJson.download_url || pollJson.url;
        if (direct) {
          return {
            provider: 'savenow',
            id,
            title: startJson.title,
            thumbnail: startJson.info?.image || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
            downloadUrl: direct
          };
        }

        await new Promise(resolve => setTimeout(resolve, 2000));
      }
    }

    throw new Error('timed out waiting for final link');
  } catch (error) {
    failures.push(`savenow: ${error.message}`);
  }

  throw new Error(failures.join(' | '));
}

module.exports = { get_ytmp3 }