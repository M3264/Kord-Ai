const { getData, storeData   } = require('./syncdb')

const warn = {
    getWarn: async function(chat, userid) {
        try {
            const allWarnings = await getData('warnings') || {}
            return allWarnings[chat]?.[userid] || []
        } catch (error) {
            return []
        }
    },

    addWarn: async function(chat, userid, reason = 'No reason provided', issuedBy = null) {
        try {
            const allWarnings = await getData('warnings') || {}
            if (!allWarnings[chat]) allWarnings[chat] = {}
            if (!allWarnings[chat][userid]) allWarnings[chat][userid] = []
            
            const newWarn = {
                reason,
                issuedBy,
                timestamp: Date.now()
            }
            
            allWarnings[chat][userid].push(newWarn)
            await storeData('warnings', allWarnings)
            return newWarn
        } catch (error) {
            return null
        }
    },

    getWcount: async function(chat, userid) {
        try {
            const warnings = await this.getWarn(chat, userid)
            return warnings.length
        } catch (error) {
            return 0
        }
    },

    resetWarn: async function(chat, userid) {
        try {
            const allWarnings = await getData('warnings') || {}
            if (allWarnings[chat]?.[userid]) {
                const count = allWarnings[chat][userid].length
                delete allWarnings[chat][userid]
                if (Object.keys(allWarnings[chat]).length === 0) {
                    delete allWarnings[chat]
                }
                await storeData('warnings', allWarnings)
                return count > 0
            }
            return false
        } catch (error) {
            return false
        }
    },

    getAllWarn: async function() {
        try {
            return await getData('warnings') || {}
        } catch (error) {
            return {}
        }
    }
}
module.exports = warn