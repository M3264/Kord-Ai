const updateEnv = async (key, val, options = {}) => {
  const fss = require('fs/promises')
  const path = require('path')
  
  const { remove = false, create = true } = options
  const envPath = path.join(__dirname, "../config.env")
  
  let data = ""
  let fileExists = false
  
  try {
    data = await fss.readFile(envPath, 'utf8')
    fileExists = true
  } catch (err) {
    if (!create && err.code === 'ENOENT') {
      throw new Error('config.env file not found and create option is false')
    }
    if (err.code !== 'ENOENT') {
      throw new Error(`Read error: ${err.message}`)
    }
  }
  
  const formatVal = (val) => {
    if (val === null || val === undefined) return ''
    if (typeof val === 'string' && (val.includes(' ') || val.includes('#') || val.includes('"'))) {
      return `"${val.replace(/"/g, '\\"')}"`
    }
    return val.toString()
  }
  
  const lines = data.split('\n')
  const keyIndex = lines.findIndex(line => {
    const trimmed = line.trim()
    return trimmed.startsWith(`${key}=`) && !trimmed.startsWith('#')
  })
  
  if (remove) {
    if (keyIndex !== -1) {
      lines.splice(keyIndex, 1)
    }
  } else {
    const fmtVal = formatVal(val)
    const newLine = `${key}=${fmtVal}`
    
    if (keyIndex !== -1) {
      lines[keyIndex] = newLine
    } else {
      const lastNonEmptyIndex = lines.findLastIndex(line => line.trim() !== '')
      if (lastNonEmptyIndex !== -1) {
        lines.splice(lastNonEmptyIndex + 1, 0, newLine)
      } else {
        lines.unshift(newLine)
      }
    }
  }
  const newData = lines
    .join('\n')
    .replace(/\n\n\n+/g, '\n\n')
    .replace(/^\n+/, '')
    .replace(/\n+$/, '\n')
  
  try {
    await fss.writeFile(envPath, newData, 'utf8')
   
    if (!remove) {
      process.env[key] = val?.toString()
    } else {
      delete process.env[key]
    }
    
    return {
      success: true,
      path: envPath,
      key,
      value: remove ? undefined : val,
      action: remove ? 'removed' : (keyIndex !== -1 ? 'updated' : 'added'),
      fileCreated: !fileExists
    }
  } catch (err) {
    throw new Error(`Write error: ${err.message}`)
  }
}

const updateEnvSudo = async (newNumber, action = 'add') => {
  const currentSudo = process.env.SUDO || ""
  const currentNumbers = currentSudo ? currentSudo.split(',').map(n => n.trim()).filter(n => n) : []
  
  let updatedNumbers
  
  switch (action) {
    case 'add':
      if (!currentNumbers.includes(newNumber)) {
        updatedNumbers = [...currentNumbers, newNumber]
      } else {
        return {
          success: false,
          message: 'Number already exists in SUDO list',
          currentValue: currentSudo
        }
      }
      break
      
    case 'remove':
      updatedNumbers = currentNumbers.filter(num => num !== newNumber)
      if (updatedNumbers.length === currentNumbers.length) {
        return {
          success: false,
          message: 'Number not found in SUDO list',
          currentValue: currentSudo
        }
      }
      break
      
    case 'replace':
      updatedNumbers = [newNumber]
      break
      
    default:
      throw new Error('Invalid action. Use: add, remove, or replace')
  }
  
  const newSudoValue = updatedNumbers.join(',')
  
  try {
    await updateEnv('SUDO', newSudoValue)
    return {
      success: true,
      action,
      number: newNumber,
      oldValue: currentSudo,
      newValue: newSudoValue
    }
  } catch (err) {
    throw new Error(`Failed to update SUDO: ${err.message}`)
  }
}

const getEnvValue = (key) => {
  return process.env[key]
}

const envExists = async () => {
  const fss = require('fs/promises')
  const path = require('path')
  const envPath = path.join(__dirname, "../config.env")
  
  try {
    await fss.access(envPath)
    return true
  } catch {
    return false
  }
}

const listEnvKeys = async () => {
  const fss = require('fs/promises')
  const path = require('path')
  const envPath = path.join(__dirname, "../config.env")
  
  try {
    const data = await fss.readFile(envPath, 'utf8')
    const keys = data
      .split('\n')
      .map(line => line.trim())
      .filter(line => line && !line.startsWith('#') && line.includes('='))
      .map(line => line.split('=')[0])
    
    return keys
  } catch (err) {
    throw new Error(`Failed to read env file: ${err.message}`)
  }
}
const addEnvSudo = (number) => updateEnvSudo(number, 'add')
const removeEnvSudo = (number) => updateEnvSudo(number, 'remove')
const replaceEnvSudo = (number) => updateEnvSudo(number, 'replace')

module.exports = { updateEnv,
  updateEnvSudo,
  addEnvSudo,
  removeEnvSudo,
  replaceEnvSudo,
  getEnvValue,
  envExists,
  listEnvKeys
  }