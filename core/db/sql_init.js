const sql_store = require('./sql')

let str = null
let isInitializing = false

const initializeStore = async () => {
    if (str) return str
    if (isInitializing) {
        return new Promise(resolve => {
            const checkInterval = setInterval(() => {
                if (str) {
                    clearInterval(checkInterval)
                    resolve(str)
                }
            }, 100)
        })
    }

    isInitializing = true
    try {
        str = new sql_store()
        await str.initialize()
        global.store = {
            chatHistory: str.chatHistory.bind(str),
            findMsg: str.findMsg.bind(str),
            loadMessage: str.loadMessage.bind(str),
            writeMessage: str.writeMessage.bind(str),
            getname: str.getname.bind(str),
            checkStr: str.checkStr.bind(str),
            dbhealth: str.dbhealth.bind(str),
            clearOld: str.clearOld.bind(str),
            bind: str.bind.bind(str),
            close: str.close.bind(str)
        }
        global.store.getMessage = async (key) => {
    try {
        if (global.store?.loadMessage) {
            const msg = await global.store.loadMessage(key.remoteJid, key.id)
            return undefined
        }
    } catch (e) {
        console.error('getMessage error:', e)
    }
    return undefined
}
        
        return str
    } finally {
        isInitializing = false
    }
}

const getStore = () => {
    if (!str) {
        throw new Error('Store not initialized. Call initializeStore() first')
    }
    return str
}
module.exports = { initializeStore,
    getStore
  }