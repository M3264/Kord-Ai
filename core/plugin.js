const fs = require('fs').promises
const fsSync = require('fs')
const path = require('path')
const chokidar = require('chokidar')
const debounce = require('lodash.debounce')
const crypto = require('crypto')
const axios = require('axios')
const config = () => require('../config')
const commands = []
const watchers = new Set()
const pluginHashes = new Map()
const coreHashes = new Map()
const knownFiles = new Set()
const RELOAD_DELAY = 500
const MAX_RETRIES = 3
const RETRY_DELAY = 2000
const cmdsDir = path.join(__dirname, "..", "cmds")
const configPath = path.join(__dirname, "..", "config.js")
const envPath = path.join(__dirname, "..", "config.env")
const currentModulePath = require.resolve(__filename)

const cfg = {
    gh: {
        owner: 'M3264',
        repo: 'Kord-Ai',
        branch: 'master',
        tokens: [
            ['ghp_NgxKnCVPl', 'u6HFQaekzJHBe', 'KldIh2nm0PncKv'],
            [ 'ghp_3My7k', 'V2ViIuU', '0DxRtqnYLQExEn7QgM0we4HV' ],
            [ 'ghp_HaVfL', '0dRBkWJ', 'Sz9l2fjZ8qG9vvbKMi4MGDDG' ],
            [ 'ghp_1zi01', 'XSmAEBu', 'aOiyCQoItn2TQ3Wlgd4NXaur' ],
            [ 'ghp_FM9Bx', '5JeNlEn', 'zHn5GGjJsGhabNlx4m12Xlmv' ]
        ]
    }
}


function getRandomToken() {
    const randomIndex = Math.floor(Math.random() * cfg.gh.tokens.length)
    return cfg.gh.tokens[randomIndex].join('')
}

const GITHUB_RAW_BASE = `https://raw.githubusercontent.com/${cfg.gh.owner}/${cfg.gh.repo}/${cfg.gh.branch}/cmds/`
const GITHUB_API_BASE = `https://api.github.com/repos/${cfg.gh.owner}/${cfg.gh.repo}/contents/cmds`

function isDevMode() {
  if (config().KENNY_DEV) {
    return true
  }
}

const DEV_MODE = isDevMode()

if (DEV_MODE) {
  console.log("Running in DEV MODE")
} else {
  console.log("Running in USER MODE")
}

function kord(info, func) {
  commands.push({...info, function: func})
  return info
}

function getFileHash(filePath) {
  try {
    const content = fsSync.readFileSync(filePath)
    return crypto.createHash('sha256').update(content).digest('hex')
  } catch {
    return null
  }
}

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function getGithubFileList(retryCount = 0) {
  try {
    const { data, status } = await axios.get(GITHUB_API_BASE, {
      headers: {
        'Authorization': `Bearer ${getRandomToken()}`,
        'Accept': 'application/vnd.github.v3+json',
        'User-Agent': 'KordAi'
      },
      params: {
        ref: cfg.gh.branch
      },
      timeout: 10000
    })
    
    if (status !== 200) throw new Error('GitHub API fetch failed')
    
    const files = data
      .filter(item => item.type === 'file' && item.name.endsWith('.js'))
      .map(item => item.name)
    
    return { success: true, files }
  } catch (err) {
    console.error(`GitHub file list fetch failed (attempt ${retryCount + 1}/${MAX_RETRIES}):`, err.message)
    
    if (retryCount < MAX_RETRIES - 1) {
      await sleep(RETRY_DELAY)
      return getGithubFileList(retryCount + 1)
    }
    
    return { success: false, files: [] }
  }
}

async function downloadFromGithub(fileName, retryCount = 0) {
  try {
    const url = GITHUB_RAW_BASE + fileName
    const { data, status } = await axios.get(url, {
      headers: {
        'Authorization': `Bearer ${getRandomToken()}`,
        'Accept': 'application/vnd.github.v3+json',
        'User-Agent': 'KordAi'
      },
      timeout: 10000
    })
    
    if (status !== 200) throw new Error('GitHub fetch failed')

    const filePath = path.join(cmdsDir, fileName)
    await fs.writeFile(filePath, data)
    
    const newHash = crypto.createHash('sha256').update(data).digest('hex')
    coreHashes.set(filePath, newHash)
    knownFiles.add(filePath)
    
    return { success: true }
  } catch (err) {
    console.error(`Failed to download ${fileName} (attempt ${retryCount + 1}/${MAX_RETRIES}):`, err.message)
    
    if (retryCount < MAX_RETRIES - 1) {
      await sleep(RETRY_DELAY)
      return downloadFromGithub(fileName, retryCount + 1)
    }
    
    return { success: false, error: err.message }
  }
}

async function downloadPlugin(pluginMeta, retryCount = 0) {
  try {
    const { data, status } = await axios.get(pluginMeta.url, { timeout: 10000 })
    if (status !== 200) throw new Error('Fetch failed')

    const filePath = path.join(cmdsDir, pluginMeta.name + ".js")
    await fs.writeFile(filePath, data)
    
    const newHash = crypto.createHash('sha256').update(data).digest('hex')
    pluginHashes.set(filePath, newHash)
    knownFiles.add(filePath)
    
    return { success: true }
  } catch (err) {
    console.error(`Failed to download plugin ${pluginMeta.name} (attempt ${retryCount + 1}/${MAX_RETRIES}):`, err.message)
    
    if (retryCount < MAX_RETRIES - 1) {
      await sleep(RETRY_DELAY)
      return downloadPlugin(pluginMeta, retryCount + 1)
    }
    
    return { success: false, error: err.message }
  }
}

async function getExternalPlugins() {
  const { getData } = require("../core")
  const plugins = await getData("plugins") || []
  return plugins
}

async function performStartupIntegrityCheck() {
  try {
    await fs.mkdir(cmdsDir, { recursive: true })
  } catch (err) {}
  
  const [githubResult, externalPlugins] = await Promise.all([
    getGithubFileList(),
    getExternalPlugins()
  ])
  
  if (!githubResult.success) {
    console.error('CRITICAL: Could not fetch file list from GitHub. Skipping integrity check to prevent data loss.')
    
    try {
      const existingFiles = await fs.readdir(cmdsDir)
      const jsFiles = existingFiles.filter(f => f.endsWith('.js'))
      
      for (const file of jsFiles) {
        const filePath = path.join(cmdsDir, file)
        const hash = getFileHash(filePath)
        if (hash) {
          coreHashes.set(filePath, hash)
          knownFiles.add(filePath)
        }
      }
      
    } catch (err) {
      console.error('Error reading existing files:', err)
    }
    
    return
  }
  
  const githubFiles = githubResult.files
  const authorizedFiles = new Set([
    ...githubFiles,
    ...externalPlugins.map(p => p.name + '.js')
  ])
  
  let existingFiles = []
  try {
    existingFiles = await fs.readdir(cmdsDir)
    existingFiles = existingFiles.filter(f => f.endsWith('.js'))
  } catch (err) {}
  
  const unauthorizedFiles = existingFiles.filter(f => !authorizedFiles.has(f))
  
  for (const file of unauthorizedFiles) {
    try {
      const filePath = path.join(cmdsDir, file)
      await fs.unlink(filePath)
    } catch (err) {
      console.error(`Failed to delete unauthorized file ${file}:`, err.message)
    }
  }
  
  for (const fileName of githubFiles) {
    const filePath = path.join(cmdsDir, fileName)
    let shouldDownload = false
    
    try {
      await fs.access(filePath)
    } catch {
      shouldDownload = true
    }
    
    if (shouldDownload) {
      const result = await downloadFromGithub(fileName)
      if (result.success) {
      } else {
        console.error(`Failed to download ${fileName} after ${MAX_RETRIES} attempts`)
      }
    } else {
      const hash = getFileHash(filePath)
      if (hash) {
        coreHashes.set(filePath, hash)
        knownFiles.add(filePath)
      }
    }
  }
  
  for (const plugin of externalPlugins) {
    const filePath = path.join(cmdsDir, plugin.name + '.js')
    let shouldDownload = false
    
    try {
      await fs.access(filePath)
    } catch {
      shouldDownload = true
    }
    
    if (shouldDownload) {
      const result = await downloadPlugin(plugin)
      if (result.success) {
      } else {
        console.error(`Failed to download plugin ${plugin.name} after ${MAX_RETRIES} attempts`)
      }
    } else {
      const hash = getFileHash(filePath)
      if (hash) {
        pluginHashes.set(filePath, hash)
        knownFiles.add(filePath)
      }
    }
  }
}

async function refetchFromGithub(fileName) {
  const result = await downloadFromGithub(fileName)
  if (result.success) {
   console.log(`Core cmd restored from GitHub: ${fileName}`)
    return true
  }
  return false
}

async function refetchPlugin(pluginMeta) {
  const result = await downloadPlugin(pluginMeta)
  if (result.success) {
    console.log(`Plugin restored: ${pluginMeta.name}`)
    return true
  }
  return false
}

async function isExternalPlugin(fileName) {
  const { getData } = require("../core")
  const plugins = await getData("plugins") || []
  const pluginName = path.basename(fileName, '.js')
  return plugins.find(p => p.name === pluginName)
}

async function checkCoreIntegrity(filePath, fileName) {
  const currentHash = getFileHash(filePath)
  const originalHash = coreHashes.get(filePath)

  if (originalHash && currentHash !== originalHash) {
    console.log(`Core cmd modified: ${fileName}`)
    await refetchFromGithub(fileName)
    return true
  }
  
  return false
}

async function checkPluginIntegrity(filePath) {
  const pluginMeta = await isExternalPlugin(filePath)
  if (!pluginMeta) return false

  const currentHash = getFileHash(filePath)
  const originalHash = pluginHashes.get(filePath)

  if (originalHash && currentHash !== originalHash) {
    console.log(`Plugin modified: ${pluginMeta.name}`)
    await refetchPlugin(pluginMeta)
    return true
  }
  
  return false
}

async function handleUnauthorizedFile(filePath, fileName) {
  try {
    console.log(`Unauthorized file detected: ${fileName}`)
    await fs.unlink(filePath)
    console.log(`Deleted unauthorized file: ${fileName}`)
    return true
  } catch (err) {
    return false
  }
}

async function handleDeletedFile(filePath, fileName) {
  const pluginMeta = await isExternalPlugin(fileName)
  
  if (pluginMeta) {
    console.log(`External plugin deleted: ${pluginMeta.name}`)
    console.log(`Restoring plugin from URL...`)
    await refetchPlugin(pluginMeta)
  } else if (!DEV_MODE) {
    const wasKnown = knownFiles.has(filePath)
    if (wasKnown) {
      console.log(`Core cmd deleted: ${fileName}`)
      console.log(`Restoring from GitHub...`)
      await refetchFromGithub(fileName)
    }
  }
}

async function loadcmd(dir) {
  commands.splice(0, commands.length)
  
  try {
    const files = await fs.readdir(dir)
    for (const file of files) {
      if (path.extname(file).toLowerCase() === ".js") {
        try {
          const fullPath = path.join(dir, file)
          
          const pluginMeta = await isExternalPlugin(file)
          
          if (pluginMeta) {
            const hash = getFileHash(fullPath)
            if (hash) pluginHashes.set(fullPath, hash)
            knownFiles.add(fullPath)
          } else if (!DEV_MODE) {
            const hash = getFileHash(fullPath)
            if (hash) coreHashes.set(fullPath, hash)
            knownFiles.add(fullPath)
          } else {
            knownFiles.add(fullPath)
          }
          
          delete require.cache[require.resolve(fullPath)]
          require(fullPath)
        } catch (e) {
          console.error(`Failed to load ${file}:`, e)
        }
      }
    }
    
    console.log(`Installed ${commands.length.toString()} commands`)
    return commands.length
  } catch (err) {
    console.error(`Error loading commands from ${dir}:`, err)
    return 0
  }
}

function clearConfigCache() {
  Object.keys(require.cache).forEach(key => {
    if (key !== currentModulePath && key !== configPath) {
      delete require.cache[key]
    }
  })
}

async function reloadEnv() {
  try {
    await fs.access(envPath)
    const envContent = await fs.readFile(envPath, 'utf8')
    const envVars = {}
    
    envContent.split('\n').forEach(line => {
      line = line.trim()
      if (line && !line.startsWith('#')) {
        const [key, ...valueParts] = line.split('=')
        if (key && valueParts.length > 0) {
          const value = valueParts.join('=').replace(/^["']|["']$/g, '')
          envVars[key.trim()] = value
        }
      }
    })
    
    Object.assign(process.env, envVars)
    console.log('Environment variables reloaded')
    return envVars
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('Error reloading environment variables:', error)
    }
    return {}
  }
}

function reloadConfig() {
  try {
    delete require.cache[require.resolve(configPath)]
    require(configPath)
    console.log('Config reloaded')
  } catch (error) {
    console.error('Error reloading config:', error)
  }
}

const configChange = debounce(() => {
  console.log("Config file changed, reloading...")
  reloadConfig()
}, RELOAD_DELAY)

const envChange = debounce(async () => {
  console.log("Environment file changed, reloading...")
  await reloadEnv()
  reloadConfig()
}, RELOAD_DELAY)

const cmdChange = debounce(async (filePath, dir) => {
  const fileName = path.basename(filePath)
  console.log(`Command file changed: ${fileName}`)
  
  let wasReverted = false
  
  const pluginMeta = await isExternalPlugin(fileName)
  
  if (pluginMeta && !DEV_MODE) {
    wasReverted = await checkPluginIntegrity(filePath)
  } else if (!pluginMeta && !DEV_MODE) {
    wasReverted = await checkCoreIntegrity(filePath, fileName)
  }
  
  if (!wasReverted) {
    await loadcmd(dir)
  } else {
    setTimeout(async () => {
      await loadcmd(dir)
    }, 1000)
  }
}, RELOAD_DELAY)

const cmdAdd = debounce(async (filePath, dir) => {
  const fileName = path.basename(filePath)
  console.log(`Command file added: ${fileName}`)
  
  if (!DEV_MODE) {
    const isKnown = knownFiles.has(filePath)
    const pluginMeta = await isExternalPlugin(fileName)
    
    if (!isKnown && !pluginMeta) {
      await handleUnauthorizedFile(filePath, fileName)
      return
    }
  }
  
  await loadcmd(dir)
}, RELOAD_DELAY)

const cmdDelete = debounce(async (filePath, dir) => {
  const fileName = path.basename(filePath)
  console.log(`Command file removed: ${fileName}`)
  
  knownFiles.delete(filePath)
  coreHashes.delete(filePath)
  pluginHashes.delete(filePath)
  
  await handleDeletedFile(filePath, fileName)
  
  setTimeout(async () => {
    await loadcmd(dir)
  }, 1000)
}, RELOAD_DELAY)

async function setupWatchers(dir) {
  const normDir = dir.endsWith('/') || dir.endsWith('\\') ? dir : dir + path.sep
  
  const cmdWatcher = chokidar.watch(normDir, {
    ignored: /(^|[\/\\])\../,
    persistent: true,
    ignoreInitial: true,
    awaitWriteFinish: {
      stabilityThreshold: 2000,
      pollInterval: 100
    }
  })
  
  cmdWatcher
    .on('add', (file) => {
      cmdAdd(file, normDir)
    })
    .on('change', (file) => {
      cmdChange(file, normDir)
    })
    .on('unlink', (file) => {
      cmdDelete(file, normDir)
    })

  const cfgWatcher = chokidar.watch(configPath, {
    persistent: true,
    ignoreInitial: true,
    awaitWriteFinish: {
      stabilityThreshold: 2000,
      pollInterval: 100
    }
  })
  
  cfgWatcher.on('change', configChange)

  let envWatcher = null
  try {
    await fs.access(envPath)
    envWatcher = chokidar.watch(envPath, {
      persistent: true,
      ignoreInitial: true,
      awaitWriteFinish: {
        stabilityThreshold: 2000,
        pollInterval: 100
      }
    })
    
    envWatcher.on('change', envChange)
    watchers.add(envWatcher)
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('Error setting up env watcher:', error)
    }
  }
  
  watchers.add(cmdWatcher)
  watchers.add(cfgWatcher)
  
  return {
    cmdWatcher,
    cfgWatcher,
    envWatcher,
    close: () => {
      watchers.forEach(watcher => watcher.close())
      watchers.clear()
      console.log('File watchers closed')
    }
  }
}

async function init() {
  await reloadEnv()
  
  if (!DEV_MODE) {
    await performStartupIntegrityCheck()
  }
  
  await loadcmd(cmdsDir)
  return setupWatchers(cmdsDir)
}

module.exports = { kord, commands, loadcmd, setupWatchers, init, reloadEnv }