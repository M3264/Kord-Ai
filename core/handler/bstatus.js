const axios = require('axios')
const config = () => require('../../config')
const { timeAgo   } = require('../func')
const { secondsToHms   } = require('../tools')
let hi

async function sendStatus() {
    try {
        const botId = `${config().OWNER_NAME}(${config().BOT_NAME})`
        const response = await axios.post('https://kordai.tech/api/status/heartbeat', {
            botId,
            metadata: {
                version: require('../../package.json').version,
                msgC: `${global.stats.msgc}`,
                cmdC: [...global.stats.cmdc.values()].reduce((a, b) => a + b, 0),
                uptime: await secondsToHms(process.uptime()),
                lastActive: timeAgo(Date.now())
            }
        }, {
            headers: {
                'x-api-key': config().KORD_API_KEY || '',
                'Content-Type': 'application/json'
            },
            timeout: 5000
        })
        if (response.data.status === 'success') {
        }
    } catch (error) {
        if (error.response) {
            const status = error.response.status
            const message = error.response.data?.message || 'Unknown error'
            console.error(`Heartbeat failed (${status}): ${message}`)
        } else if (error.request) {
            console.error('No response from server')
        } else {
            console.error('Error sending heartbeat:', error.message)
        }
    }
}


async function startStatus() {
    if (hi) {
        clearInterval(hi)
    }
    const aih = async () => {
        try {
            await sendStatus()
        } catch (error) {
            setTimeout(aih, 5000)
        }
    }
    await aih()
    hi = setInterval(sendStatus, 5 * 60 * 1000)
}

async function stopStatus() {
    if (hi) {
        clearInterval(hi)
        hi = null
    }
}

module.exports = { sendStatus, startStatus, stopStatus   }