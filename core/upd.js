const fs = require('fs').promises
const path = require('path')
const { spawn, exec   } = require('child_process')
const fetch = require('node-fetch')
const { prefix   } = require('./func')
const { getPlatformInfo   } = require('./dclient')

const cfg = {
    gh: {
        owner: 'M3264',
        repo: 'Kord-Ai',
        branch: 'master',
        tokenParts: ['ghp_', 'Uz7zarUX9', 'nY0jeg9Gk3MD', 'LgD5g1ksm1jlBPN'] //don't worry, it's a dummy account
    },
    root: path.resolve(__dirname, '..'),
    ver: path.join(path.resolve(__dirname, '..'), '.version'),
    skip: ['node_modules', 'config.env', 'config.js', '.env', 'session', path.join('..', '../core/session')]
}

async function req(url) {
    const res = await fetch(url, {
        headers: {
            'Authorization': `Bearer ${cfg.gh.tokenParts.join('')}`,
            'Accept': 'application/vnd.github.v3+json',
            'User-Agent': 'KordAi'
        }
    })
    if (!res.ok) throw new Error(`API error: ${res.status}`)
    return res
}

function skip(p) {
    const norm = path.normalize(p).replace(/\\/g, '/')
    return cfg.skip.some(s => {
        const ns = path.normalize(s).replace(/\\/g, '/')
        return norm === ns || norm.startsWith(ns + '/') || norm.includes('/' + ns + '/')
    })
}

async function installDeps() {
    return new Promise((resolve, reject) => {
        exec("npm install", { cwd: cfg.root }, (err, stdout, stderr) => {
            if (err) {
                console.error('Yarn install failed:', err.message)
                reject(err)
            } else {
                console.log('Dependencies installed successfully')
                resolve()
            }
        })
    })
}

function restart() {
    return new Promise((resolve) => {
        exec("npx pm2 restart kord-v2", (err, stdout, stderr) => {
            if (err) {
                console.log('PM2 restart failed, using npm start')
                exec("npm start", (err2) => {
                    if (err2) {
                        console.error('Both PM2 and npm start failed:', err2.message)
                        process.exit(1)
                    }
                    resolve()
                })
            } else {
                console.log('PM2 restart successful')
                resolve()
            }
        })
    })
}

async function mkDir(d) {
    try { await fs.access(d) } catch { await fs.mkdir(d, { recursive: true }) }
}

async function checkAvailableUpdates() {
    try {
        let curr
        try {
            curr = (await fs.readFile(cfg.ver, 'utf-8')).trim()
        } catch {
            const res = await req(`https://api.github.com/repos/${cfg.gh.owner}/${cfg.gh.repo}/commits?per_page=2`)
            const commits = await res.json()
            curr = commits.length > 1 ? commits[1].sha : commits[0].sha
            await fs.writeFile(cfg.ver, curr)
        }

        const latestRes = await req(`https://api.github.com/repos/${cfg.gh.owner}/${cfg.gh.repo}/commits/${cfg.gh.branch}`)
        const latest = await latestRes.json()

        if (curr === latest.sha) {
            return {
                upToDate: true,
                curr: curr.substring(0, 8),
                latest: latest.sha.substring(0, 8),
                msg: latest.commit.message
            }
        }

        const cmpRes = await req(`https://api.github.com/repos/${cfg.gh.owner}/${cfg.gh.repo}/compare/${curr}...${latest.sha}`)
        const cmp = await cmpRes.json()

        const commits = cmp.commits.map(c => ({
            hash: c.sha.substring(0, 8),
            msg: c.commit.message,
            date: new Date(c.commit.author.date).toLocaleDateString()
        }))

        return {
            upToDate: false,
            curr: curr.substring(0, 8),
            latest: latest.sha.substring(0, 8),
            commits,
            totalCommits: commits.length
        }

    } catch (e) {
        throw e
    }
}

async function update() {
    try {
        let curr
        try {
            curr = (await fs.readFile(cfg.ver, 'utf-8')).trim()
        } catch {
            const res = await req(`https://api.github.com/repos/${cfg.gh.owner}/${cfg.gh.repo}/commits?per_page=2`)
            const commits = await res.json()
            curr = commits.length > 1 ? commits[1].sha : commits[0].sha
            await fs.writeFile(cfg.ver, curr)
        }

        const latestRes = await req(`https://api.github.com/repos/${cfg.gh.owner}/${cfg.gh.repo}/commits/${cfg.gh.branch}`)
        const latest = await latestRes.json()

        if (curr === latest.sha) {
            return {
                ok: true,
                upToDate: true,
                curr: curr.substring(0, 8),
                latest: latest.sha.substring(0, 8),
                msg: latest.commit.message
            }
        }

        const cmpRes = await req(`https://api.github.com/repos/${cfg.gh.owner}/${cfg.gh.repo}/compare/${curr}...${latest.sha}`)
        const cmp = await cmpRes.json()

        const commits = cmp.commits.map(c => ({
            hash: c.sha.substring(0, 8),
            msg: c.commit.message
        }))

        const files = cmp.files || []
        const updated = []
        const removed = []
        const failed = []
        let hasPackageJson = false

        for (const f of files) {
            if (skip(f.filename)) continue

            if (f.filename === 'package.json') hasPackageJson = true

            if (f.status === 'removed') {
                try {
                    await fs.unlink(path.join(cfg.root, f.filename))
                    removed.push(f.filename)
                } catch (e) {
                    if (e.code !== 'ENOENT') failed.push(f.filename)
                }
            } else {
                try {
                    const url = `https://raw.githubusercontent.com/${cfg.gh.owner}/${cfg.gh.repo}/${latest.sha}/${f.filename}`
                    const res = await req(url)
                    const content = await res.arrayBuffer()
                    const fullPath = path.join(cfg.root, f.filename)
                    await mkDir(path.dirname(fullPath))
                    await fs.writeFile(fullPath, Buffer.from(content))
                    updated.push(f.filename)
                } catch {
                    failed.push(f.filename)
                }
            }
        }

        if (failed.length === 0) {
            await fs.writeFile(cfg.ver, latest.sha)
        }

        try { require('./theme-patch') } catch {}
        if (hasPackageJson && failed.length === 0) {
            try {
                await installDeps()
            } catch (e) {
                console.error('Failed to install dependencies:', e.message)
            }
        }

        const needRestart = [...updated, ...removed].some(f => {
            if (f.includes('/cmds/') || f.includes('/plugins/')) return false
            return f.includes('core/') || f.includes('core\\') || f.startsWith('core/') || f.startsWith('core\\') || f.includes('index.js') || f.includes('package.json')
        })

        return {
            ok: failed.length === 0,
            upToDate: false,
            curr: curr.substring(0, 8),
            latest: latest.sha.substring(0, 8),
            commits,
            updated,
            removed,
            failed,
            needRestart,
            total: files.length
        }

    } catch (e) {
        throw e
    }
}

async function checkNdUpdate() {
    try {
      const platformInfo = getPlatformInfo()
  if (platformInfo.platform == 'render')  return
        const result = await update()
        
        if (result.upToDate) {
            console.log('Bot is up to date')
            return true
        }

        if (!result.ok) {
            console.log(`Update failed with ${result.failed.length} errors`)
            return false
        }

        console.log('Update completed successfully')
        result.commits.forEach((c, i) => {
            console.log(`${i + 1}. [${c.hash}] ${c.msg}`)
        })

        if (result.needRestart) {
            console.log('Restarting bot...')
            await restart()
        }

        return true
    } catch (e) {
        console.error('Auto-update error:', e.message)
        return false
    }
}

async function updateBot(m, text) {
    try {
        if (m.client.platform == "render") {
            const latestRes = await req(`https://api.github.com/repos/${cfg.gh.owner}/${cfg.gh.repo}/commits/${cfg.gh.branch}`)
            const latest = await latestRes.json()
            if (process.env.RENDER_GIT_COMMIT == latest.sha) return await m.send("Bot is up to date")
            await m.send("updating..")
            return await updateApp()
        }

        if (!text || text.trim() === '') {
            await m.send("Checking for updates...")
            
            const availableUpdates = await checkAvailableUpdates()
            
            if (availableUpdates.upToDate) {
                await m.send(`Bot is up to date\n`)
                return
            }
            
            const commitList = availableUpdates.commits
                .slice(0, 10)
                .map((c, i) => `${i + 1}. [${c.hash}] ${c.msg} (${c.date})`)
                .join('\n')
            
            const moreCommits = availableUpdates.totalCommits > 10 
                ? `\n... and ${availableUpdates.totalCommits - 10} more commits`
                : ''
            
            const msg = `Updates Available\n\n` +
                       `Total updates: ${availableUpdates.totalCommits}\n\n` +
                       `Recent update:\n${commitList}${moreCommits}\n\n` +
                       `Use *${prefix}update now* to update`
            
            await m.sendPillButtons(msg, [{ id: `${prefix}update now`, text: 'Update now' }])
            return
        }
        
        if (text.trim().toLowerCase() === 'now') {
            await m.send("Updating...")
            
            const result = await update()
            
            if (result.upToDate) {
                await m.send(`Bot is up to date`)
                return
            }
            
            if (!result.ok) {
                await m.send(`Update failed with ${result.failed.length} errors`)
                return
            }
            
            const commitList = result.commits
                .map((c, i) => `${i + 1}. [${c.hash}] ${c.msg}`)
                .join('\n')
            
            const msg = `Update completed successfully\n\nApplied commits:\n${commitList}`
            await m.send(msg)
            
            if (result.needRestart) {
                await m.send("Restarting bot...")
                await restart()
            }
            return
        }
        
        await m.send(`Invalid argument. Use:\n${prefix}update - Check available updates\n${prefix}update now - Update now`)
        
    } catch (e) {
        console.error('Update error:', e)
        await m.send(`Update failed: ${e.message}`)
    }
}

module.exports = { updateBot, checkNdUpdate   }