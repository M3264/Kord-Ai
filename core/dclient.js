const config = () => require('../config')
const pm2 = require('pm2')

function getPlatformInfo() {
  const env = process.env || {}

  let platform = 'unknown'
  let details = {}

  if (env.DYNO) {
    platform = 'heroku'
    details = {
      dyno: env.DYNO,
      appName: env.HEROKU_APP_NAME,
      region: env.HEROKU_REGION,
      url: env.HEROKU_APP_NAME ? `https://${env.HEROKU_APP_NAME}.herokuapp.com` : null
    }
  } else if (env.RENDER || env.RENDER_SERVICE_ID) {
    platform = 'render'
    details = {
      serviceId: env.RENDER_SERVICE_ID,
      serviceName: env.RENDER_SERVICE_NAME,
      region: env.RENDER_REGION,
      url: env.RENDER_EXTERNAL_URL || (env.RENDER_SERVICE_NAME ? `https://${env.RENDER_SERVICE_NAME}.onrender.com` : null)
    }
  } else if (env.P_SERVER_UUID || env.P_SERVER_ALLOCATION_LIMIT) {
    platform = 'pterodactyl(panel)'
    details = {
      serverUuid: env.P_SERVER_UUID,
      serverLocation: env.P_SERVER_LOCATION,
      serverMemory: env.SERVER_MEMORY,
      serverIp: env.SERVER_IP,
      serverPort: env.SERVER_PORT,
      url: env.SERVER_IP && env.SERVER_PORT ? `http://${env.SERVER_IP}:${env.SERVER_PORT}` : null
    }
  } else if (env.VERCEL || env.VERCEL_URL) {
    platform = 'vercel'
    details = {
      region: env.VERCEL_REGION,
      url: env.VERCEL_URL ? `https://${env.VERCEL_URL}` : null,
      env: env.VERCEL_ENV,
      branchUrl: env.VERCEL_BRANCH_URL ? `https://${env.VERCEL_BRANCH_URL}` : null
    }
  } else if (env.NETLIFY || env.NETLIFY_BUILD_BASE) {
    platform = 'netlify'
    details = {
      siteId: env.NETLIFY_SITE_ID,
      siteName: env.NETLIFY_SITE_NAME,
      deployId: env.NETLIFY_DEPLOY_ID,
      url: env.URL || (env.NETLIFY_SITE_NAME ? `https://${env.NETLIFY_SITE_NAME}.netlify.app` : null),
      deployUrl: env.DEPLOY_URL
    }
  } else if (env.RAILWAY_ENVIRONMENT || env.RAILWAY_PROJECT_ID) {
    platform = 'railway'
    details = {
      environment: env.RAILWAY_ENVIRONMENT,
      projectId: env.RAILWAY_PROJECT_ID,
      serviceId: env.RAILWAY_SERVICE_ID,
      url: env.RAILWAY_STATIC_URL || env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : null
    }
  } else if (env.GOOGLE_CLOUD_PROJECT || env.GAE_APPLICATION || env.K_SERVICE) {
    platform = 'gcp'
    details = {
      project: env.GOOGLE_CLOUD_PROJECT,
      service: env.K_SERVICE || env.GAE_SERVICE,
      region: env.GOOGLE_CLOUD_REGION,
      url: env.GAE_APPLICATION ? `https://${env.GOOGLE_CLOUD_PROJECT}.appspot.com` : null
    }
  } else if (env.AWS_REGION || env.AWS_LAMBDA_FUNCTION_NAME || env.AWS_EXECUTION_ENV) {
    platform = 'aws'
    details = {
      region: env.AWS_REGION,
      functionName: env.AWS_LAMBDA_FUNCTION_NAME,
      executionEnv: env.AWS_EXECUTION_ENV,
      url: env.AWS_LAMBDA_FUNCTION_NAME && env.AWS_REGION ? 
        `https://${env.AWS_LAMBDA_FUNCTION_NAME}.lambda-url.${env.AWS_REGION}.on.aws` : null
    }
  } else if (env.WEBSITE_SITE_NAME || env.AZURE_FUNCTIONS_ENVIRONMENT) {
    platform = 'azure'
    details = {
      siteName: env.WEBSITE_SITE_NAME,
      resourceGroup: env.WEBSITE_RESOURCE_GROUP,
      subscription: env.WEBSITE_OWNER_NAME,
      url: env.WEBSITE_SITE_NAME ? `https://${env.WEBSITE_SITE_NAME}.azurewebsites.net` : null
    }
  } else if (env.APP_NAME && env.DIGITALOCEAN_APP_DOMAIN) {
    platform = 'digitalocean'
    details = {
      appName: env.APP_NAME,
      domain: env.DIGITALOCEAN_APP_DOMAIN,
      url: `https://${env.DIGITALOCEAN_APP_DOMAIN}`
    }
  } else if (env.FLY_APP_NAME || env.FLY_REGION) {
    platform = 'fly'
    details = {
      appName: env.FLY_APP_NAME,
      region: env.FLY_REGION,
      allocId: env.FLY_ALLOC_ID,
      url: env.FLY_APP_NAME ? `https://${env.FLY_APP_NAME}.fly.dev` : null
    }
  } else if (env.REPL_ID || env.REPLIT_DB_URL) {
    platform = 'replit'
    details = {
      replId: env.REPL_ID,
      owner: env.REPL_OWNER,
      slug: env.REPL_SLUG,
      url: env.REPL_SLUG && env.REPL_OWNER ? `https://${env.REPL_SLUG}.${env.REPL_OWNER}.repl.co` : null
    }
  } else if (env.NODE_ENV === 'development' || (!env.NODE_ENV && !env.PORT)) {
    platform = 'local'
    details = {
      user: env.USER || env.USERNAME,
      home: env.HOME || env.USERPROFILE,
      shell: env.SHELL,
      url: `http://localhost:${env.PORT || 3000}`
    }
  } else if (env.SSH_CLIENT || env.SSH_CONNECTION || env.HOSTNAME) {
    platform = 'vps'
    details = {
      hostname: env.HOSTNAME,
      user: env.USER,
      shell: env.SHELL,
      sshClient: env.SSH_CLIENT,
      url: env.HOSTNAME && env.PORT ? `http://${env.HOSTNAME}:${env.PORT}` : null
    }
  }

  const cleanDetails = {}
  Object.keys(details).forEach(key => {
    if (details[key] !== undefined && details[key] !== null && details[key] !== '') {
      cleanDetails[key] = details[key]
    }
  })

  return {
    platform,
    isProduction: env.NODE_ENV === 'production',
    isCloud: platform !== 'local' && platform !== 'unknown' && platform !== 'vps',
    port: parseInt(env.PORT) || 3000,
    nodeVersion: process.version || 'unknown',
    ...cleanDetails
  }
}

async function setVar(key, value) {
  const platformInfo = getPlatformInfo()
  if (platformInfo.platform !== 'render') {
    throw new Error(`Eish, Render is only supported for now.. Current platform: ${platformInfo.platform}`)
  }
  const apiKey = config().RENDER_API_KEY
  const serviceId = platformInfo.serviceId
  if (!apiKey) {
    throw new Error('RENDER_API_KEY is required in config')
  }
  if (!serviceId) {
    throw new Error('Unable to detect Render service ID')
  }
  try {
    const response = await fetch(`https://api.render.com/v1/services/${serviceId}/env-vars/${key}`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        'authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        value: value
      })
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`Failed to set variable: ${error}`)
    }
    const result = await response.json()
    await restartRender()
     await new Promise((resolve) => pm2.stop('kord-v2', resolve))
    return { success: true, data: result }
  } catch (error) {
    throw new Error(`Error setting variable: ${error.message}`)
  }
}

async function updateVar(key, value) {
  const platformInfo = getPlatformInfo()
  if (platformInfo.platform !== 'render') {
    throw new Error(`Eish, Render is only supported for now.. Current platform: ${platformInfo.platform}`)
  }
  const apiKey = config().RENDER_API_KEY
  const serviceId = platformInfo.serviceId
  if (!apiKey) {
    throw new Error('RENDER_API_KEY is required in config')
  }
  if (!serviceId) {
    throw new Error('Unable to detect Render service ID')
  }
  try {
    const varsResponse = await fetch(`https://api.render.com/v1/services/${serviceId}/env-vars`, {
      headers: {
        'Authorization': `Bearer ${apiKey}`
      }
    })
    if (!varsResponse.ok) {
      throw new Error('Failed to fetch existing variables')
    }
    const vars = await varsResponse.json()
    const existingVar = vars.find(v => v.key === key)
    if (!existingVar) {
      throw new Error(`Variable '${key}' not found`)
    }
    const response = await fetch(`https://api.render.com/v1/services/${serviceId}/env-vars/${existingVar.key}`, {
      method: 'PUT',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        value: value
      })
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`Failed to update variable: ${error}`)
    }
    
    const result = await response.json()
    await restartRender()
     await new Promise((resolve) => pm2.stop('kord-v2', resolve))
    return { success: true, data: result }
  } catch (error) {
    throw new Error(`Error updating variable: ${error.message}`)
  }
}

async function delVar(key) {
  const platformInfo = getPlatformInfo()
  if (platformInfo.platform !== 'render') {
    throw new Error(`Eish, Render is only supported for now.. Current platform: ${platformInfo.platform}`)
  }
  const apiKey = config().RENDER_API_KEY
  const serviceId = platformInfo.serviceId
  if (!apiKey) {
    throw new Error('RENDER_API_KEY is required in config')
  }
  if (!serviceId) {
    throw new Error('Unable to detect Render service ID')
  }
  try {
    const varsResponse = await fetch(`https://api.render.com/v1/services/${serviceId}/env-vars`, {
      headers: {
        'Authorization': `Bearer ${apiKey}`
      }
    })
    if (!varsResponse.ok) {
      throw new Error('Failed to fetch existing variables')
    }
    const vars = await varsResponse.json()
    const existingVar = vars.find(v => v.key === key)
    if (!existingVar) {
      throw new Error(`Variable '${key}' not found`)
    }
    const response = await fetch(`https://api.render.com/v1/services/${serviceId}/env-vars/${existingVar.key}`, {
      method: 'DELETE',
      headers: {
        'Authorization': `Bearer ${apiKey}`
      }
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`Failed to delete variable: ${error}`)
    }
    await restartRender()
     await new Promise((resolve) => pm2.stop('kord-v2', resolve))
    return { success: true, message: `Variable '${key}' deleted successfully` }
  } catch (error) {
    throw new Error(`Error deleting variable: ${error.message}`)
  }
}

async function getVars() {
  const platformInfo = getPlatformInfo()
  if (platformInfo.platform !== 'render') {
    throw new Error(`Eish, Render is only supported for now.. Current platform: ${platformInfo.platform}`)
  }
  const apiKey = config().RENDER_API_KEY
  const serviceId = platformInfo.serviceId
  if (!apiKey) {
    throw new Error('RENDER_API_KEY is required in config')
  }
  if (!serviceId) {
    throw new Error('Unable to detect Render service ID')
  }
  try {
    const response = await fetch(`https://api.render.com/v1/services/${serviceId}/env-vars`, {
      headers: {
        'Authorization': `Bearer ${apiKey}`
      }
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`Failed to get variables: ${error}`)
    }
    const vars = await response.json()
    return { success: true, data: vars }
  } catch (error) {
    throw new Error(`Error getting variables: ${error.message}`)
  }
}

async function restartRender() {
  const platformInfo = getPlatformInfo()
  if (platformInfo.platform !== 'render') {
    throw new Error(`Eish, Render is only supported for now.. Current platform: ${platformInfo.platform}`)
  }
  const apiKey = config().RENDER_API_KEY
  const serviceId = platformInfo.serviceId
  if (!apiKey) {
    throw new Error('RENDER_API_KEY is required in config')
  }
  if (!serviceId) {
    throw new Error('Unable to detect Render service ID')
  }
  try {
    const response = await fetch(`https://api.render.com/v1/services/${serviceId}/deploys`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        clearCache: 'do_not_clear'
      })
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`Failed to trigger deployment: ${error}`)
    }
    const result = await response.json()
    return { 
      success: true, 
      message: 'Deployment triggered successfully',
      deployId: result.id,
      status: result.status,
      data: result 
    }
  } catch (error) {
    throw new Error(`Error triggering deployment: ${error.message}`)
  }
}

async function updateApp() {
  const platformInfo = getPlatformInfo()
  if (platformInfo.platform !== 'render') {
    throw new Error(`Eish, Render is only supported for now.. Current platform: ${platformInfo.platform}`)
  }
  const apiKey = config().RENDER_API_KEY
  const serviceId = platformInfo.serviceId
  if (!apiKey) {
    throw new Error('RENDER_API_KEY is required in config')
  }
  if (!serviceId) {
    throw new Error('Unable to detect Render service ID')
  }
  try {
    const response = await fetch(`https://api.render.com/v1/services/${serviceId}/deploys`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        clearCache: 'clear'
      })
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`Failed to trigger deployment: ${error}`)
    }
    const result = await response.json()
    return { 
      success: true, 
      message: 'Deployment triggered successfully',
      deployId: result.id,
      status: result.status,
      data: result 
    }
  } catch (error) {
    throw new Error(`Error triggering deployment: ${error.message}`)
  }
}

async function getDeployStatus(deployId) {
  const platformInfo = getPlatformInfo()
  if (platformInfo.platform !== 'render') {
    throw new Error(`Eish, Render is only supported for now.. Current platform: ${platformInfo.platform}`)
  }
  const apiKey = config().RENDER_API_KEY
  const serviceId = platformInfo.serviceId
  if (!apiKey) {
    throw new Error('RENDER_API_KEY is required in config')
  }
  if (!serviceId) {
    throw new Error('Unable to detect Render service ID')
  }
  try {
    const response = await fetch(`https://api.render.com/v1/services/${serviceId}/deploys/${deployId}`, {
      headers: {
        'Authorization': `Bearer ${apiKey}`
      }
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`Failed to get deployment status: ${error}`)
    }
    const result = await response.json()
    return { success: true, data: result }
  } catch (error) {
    throw new Error(`Error getting deployment status: ${error.message}`)
  }
}

module.exports = { getPlatformInfo, setVar, updateVar, delVar, getVars, updateApp, restartRender, getDeployStatus   }