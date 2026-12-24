
const mongoose = require('mongoose')
const economy = require('./economy')

const dailycd = 8.64e+7
const workcd = 3.6e+6
const robcd = 1.8e+7
const loancd = 6.048e+8
const crimecd = 7.2e+6
const slotscd = 6e+4
const begcd = 3e+5
const huntcd = 1.8e+6
const minecd = 1.8e+6
const fishcd = 1.2e+6
const gamblecd = 6e+4
const coincd = 3e+4

const defaultShop = [
    { name: "Phone", price: 15000, description: "Latest smartphone" },
    { name: "Laptop", price: 50000, description: "Gaming laptop" },
    { name: "Watch", price: 8000, description: "Smart watch" },
    { name: "Headphones", price: 5000, description: "Wireless headphones" },
    { name: "Camera", price: 25000, description: "Professional camera" },
    { name: "Bike", price: 75000, description: "Mountain bike" },
    { name: "Car", price: 500000, description: "Luxury car" },
    { name: "House", price: 2000000, description: "Dream house" }
]

const crimes = [
    { name: "pickpocket", minReward: 100, maxReward: 500, successRate: 0.7 },
    { name: "shoplift", minReward: 200, maxReward: 800, successRate: 0.6 },
    { name: "break in", minReward: 500, maxReward: 1500, successRate: 0.5 },
    { name: "heist", minReward: 1000, maxReward: 5000, successRate: 0.3 }
]

function formatCooldown(millisec) {
    if (millisec < 1000) return `1s`
    var seconds = Math.floor(millisec / 1000)
    var minutes = Math.floor(seconds / 60)
    var hours = Math.floor(minutes / 60)
    var days = Math.floor(hours / 24)
    seconds %= 60
    minutes %= 60
    hours %= 24
    let result = ""
    if (days > 0) result += `${days}d, `
    if (hours > 0) result += `${hours}h, `
    if (minutes > 0) result += `${minutes}m, `
    result += `${seconds}s`
    return result.trim().replace(/,$/, "")
}

async function findUser(userID, guildID) {
    if (!userID || !guildID) return null
    let user = await economy.findOne({ userID, guildID })
    if (!user) {
        user = new economy({ userID, guildID })
        await user.save()
    }
    return user
}

module.exports = {
    async connect(uri) {
        if (!uri) throw new TypeError("Please provide a Mongoose URI")
        return mongoose.connect(uri)
    },
    async cooldown(userID, guildID, field, ms) {
        const user = await findUser(userID, guildID)
        const left = ms - (Date.now() - (user[field] || 0))
        if (left > 0) return { cd: true, cdL: formatCooldown(left) }
        user[field] = Date.now()
        await user.save()
        return { cd: false }
    },
    async balance(userID, guildID) {
        if (!userID || !guildID) throw new TypeError("Please Provide a User and Guild ID")
        const user = await findUser(userID, guildID)
        return { wallet: user.wallet, bank: user.bank, bankCapacity: user.bankCapacity }
    },
    async give(userID, guildID, amount) {
        if (!userID || !guildID || !amount) throw new TypeError("Missing arguments")
        if (isNaN(amount) || amount < 0) throw new TypeError("Amount must be a positive number")
        const user = await findUser(userID, guildID)
        user.wallet += parseInt(amount)
        await user.save()
        return { amount: parseInt(amount) }
    },
    async deduct(userID, guildID, amount) {
        if (!userID || !guildID || !amount) throw new TypeError("Missing arguments")
        if (isNaN(amount) || amount < 0) throw new TypeError("Amount must be a positive number")
        const user = await findUser(userID, guildID)
        const deductedAmount = Math.min(user.wallet, parseInt(amount))
        user.wallet -= deductedAmount
        await user.save()
        return { amount: deductedAmount }
    },
    async lb(guildID, count = 10) {
        if (!guildID) throw new TypeError("Please Provide a Guild ID")
        const users = await economy.find({ guildID }).exec()
        return users.sort((a, b) => (b.wallet + b.bank) - (a.wallet + a.bank)).slice(0, count)
    },
    async getallUsers(guildID) {
        if (!guildID) throw new TypeError("Please Provide a Guild ID")
        return await economy.find({ guildID })
    },
    async daily(userID, guildID, amount) {
        const user = await findUser(userID, guildID)
        if (dailycd - (Date.now() - user.daily) > 0) return { cd: true, cdL: formatCooldown(dailycd - (Date.now() - user.daily)) }
        const now = Date.now()
        user.dailyStreak = (now - user.daily < dailycd * 2) ? (user.dailyStreak || 0) + 1 : 1
        const finalAmount = parseInt(amount) + Math.floor(amount * (user.dailyStreak * 0.05))
        user.daily = now
        user.wallet += finalAmount
        await user.save()
        return { amount: finalAmount, streak: user.dailyStreak }
    },
    async deposit(userID, guildID, amount) {
        const user = await findUser(userID, guildID)
        let depositAmount = (amount === 'all') ? user.wallet : parseInt(amount)
        if (isNaN(depositAmount) || depositAmount <= 0) return { invalid: true }
        if (depositAmount > user.wallet) return { noten: true }
        const finalAmount = Math.min(depositAmount, user.bankCapacity - user.bank)
        if (finalAmount <= 0) return { full: true }
        user.bank += finalAmount
        user.wallet -= finalAmount
        await user.save()
        return { noten: false, amount: finalAmount }
    },
    async withdraw(userID, guildID, wAmount) {
        const user = await findUser(userID, guildID)
        let amount = (wAmount === "all") ? user.bank : parseInt(wAmount)
        if (isNaN(amount) || amount <= 0) return { invalid: true }
        if (amount > user.bank) return { noten: true }
        user.wallet += amount
        user.bank -= amount
        await user.save()
        return { amount }
    },
    async work(userID, guildID) {
        const user = await findUser(userID, guildID)
        if (workcd - (Date.now() - user.work) > 0) return { cd: true, cdL: formatCooldown(workcd - (Date.now() - user.work)) }
        const amount = Math.floor(Math.random() * 2000) + 500
        user.work = Date.now()
        user.wallet += amount
        await user.save()
        return { amount }
    },
    async rob(userID, guildID, targetID) {
        const user = await findUser(userID, guildID)
        const target = await findUser(targetID, guildID)
        if (robcd - (Date.now() - user.rob) > 0) return { cd: true, cdL: formatCooldown(robcd - (Date.now() - user.rob)) }
        if (target.wallet < 500) return { lowbal: true }
        user.rob = Date.now()
        if (Math.random() > 0.4) {
            const amount = Math.floor(Math.random() * (target.wallet * 0.3)) + 100
            user.wallet += amount
            target.wallet -= amount
            await user.save()
            await target.save()
            return { success: true, amount }
        }
        const fine = Math.floor(Math.random() * 1000) + 200
        user.wallet = Math.max(0, user.wallet - fine)
        await user.save()
        return { success: false, fine }
    },
    async crime(userID, guildID, crimeType) {
        const user = await findUser(userID, guildID)
        if (crimecd - (Date.now() - user.crime) > 0) return { cd: true, cdL: formatCooldown(crimecd - (Date.now() - user.crime)) }
        const crime = crimeType ? crimes.find(c => c.name.toLowerCase() === crimeType.toLowerCase()) : crimes[Math.floor(Math.random() * crimes.length)]
        if (!crime) return { invalidCrime: true }
        user.crime = Date.now()
        if (Math.random() < crime.successRate) {
            const amount = Math.floor(Math.random() * (crime.maxReward - crime.minReward + 1)) + crime.minReward
            user.wallet += amount
            await user.save()
            return { success: true, amount, crimeName: crime.name }
        }
        const fine = Math.floor(Math.random() * crime.maxReward * 0.5) + crime.minReward
        user.wallet = Math.max(0, user.wallet - fine)
        await user.save()
        return { success: false, fine, crimeName: crime.name }
    },
    async loan(userID, guildID, amount) {
        if (isNaN(amount) || amount < 1000) return { tooLow: true }
        if (amount > 50000) return { tooHigh: true }
        const user = await findUser(userID, guildID)
        if (user.loan && user.loan.amount > 0) return { hasLoan: true, loanAmount: user.loan.amount }
        if (loancd - (Date.now() - user.loan.lastTaken) > 0) return { cd: true, cdL: formatCooldown(loancd - (Date.now() - user.loan.lastTaken)) }
        const totalOwed = Math.floor(amount * 1.15)
        user.wallet += parseInt(amount)
        user.loan = { amount: totalOwed, lastTaken: Date.now() }
        await user.save()
        return { amount: parseInt(amount), totalOwed, interest: 15 }
    },
    async payLoan(userID, guildID, amount) {
        const user = await findUser(userID, guildID)
        if (!user.loan || user.loan.amount <= 0) return { noLoan: true }
        let paymentAmount = (amount === "all") ? user.loan.amount : parseInt(amount)
        if (isNaN(paymentAmount) || paymentAmount <= 0) return { invalid: true }
        if (paymentAmount > user.wallet) return { insufficient: true }
        const paid = Math.min(paymentAmount, user.loan.amount)
        user.wallet -= paid
        user.loan.amount -= paid
        await user.save()
        return { fullPaid: user.loan.amount <= 0, amount: paid, remaining: user.loan.amount }
    },
    async slots(userID, guildID, bet) {
        if (isNaN(bet) || bet < 100) return { invalid: true }
        const user = await findUser(userID, guildID)
        if (slotscd - (Date.now() - user.slots) > 0) return { cd: true, cdL: formatCooldown(slotscd - (Date.now() - user.slots)) }
        if (user.wallet < bet) return { insufficient: true }
        const emojis = ['🍒', '🍋', '🍊', '🍇', '💎', '7️⃣']
        const result = Array.from({ length: 3 }, () => emojis[Math.floor(Math.random() * emojis.length)])
        user.slots = Date.now()
        let winnings = -bet
        if (result[0] === result[1] && result[1] === result[2]) winnings = result[0] === '💎' ? bet * 10 : result[0] === '7️⃣' ? bet * 7 : bet * 3
        else if (result[0] === result[1] || result[1] === result[2] || result[0] === result[2]) winnings = bet * 1.5
        user.wallet += Math.floor(winnings)
        await user.save()
        return { result, winnings: Math.floor(winnings), newBalance: user.wallet }
    },
    async transfer(fromUserID, toUserID, guildID, amount) {
        if (isNaN(amount) || amount <= 0) return { invalid: true }
        const fromUser = await findUser(fromUserID, guildID)
        const toUser = await findUser(toUserID, guildID)
        if (!fromUser || !toUser) return { userNotFound: true }
        if (fromUser.wallet < amount) return { insufficient: true }
        fromUser.wallet -= parseInt(amount)
        toUser.wallet += parseInt(amount)
        await fromUser.save()
        await toUser.save()
        return { amount: parseInt(amount) }
    },
    async getShop() { return defaultShop },
    async buyItem(userID, guildID, itemName) {
        const user = await findUser(userID, guildID)
        const item = isNaN(itemName) ? defaultShop.find(i => i.name.toLowerCase() === itemName.toLowerCase()) : defaultShop[parseInt(itemName) - 1]
        if (!item) return { notfound: true }
        if (user.wallet < item.price) return { insufficient: true }
        user.wallet -= item.price
        const existingItem = user.inventory.find(i => i.name === item.name)
        if (existingItem) existingItem.quantity += 1
        else user.inventory.push({ name: item.name, price: item.price, quantity: 1, description: item.description })
        user.markModified('inventory')
        await user.save()
        return { item, newBalance: user.wallet }
    },
    async sellItem(userID, guildID, itemName, quantity = 1) {
        const user = await findUser(userID, guildID)
        if (!user.inventory || user.inventory.length === 0) return { noItems: true }
        const itemIndex = user.inventory.findIndex(i => i.name.toLowerCase() === itemName.toLowerCase())
        if (itemIndex === -1) return { notfound: true }
        const item = user.inventory[itemIndex]
        if (item.quantity < quantity) return { insufficient: true, has: item.quantity }
        const sellPrice = Math.floor(item.price * 0.6 * quantity)
        user.wallet += sellPrice
        item.quantity -= quantity
        if (item.quantity <= 0) user.inventory.splice(itemIndex, 1)
        user.markModified('inventory')
        await user.save()
        return { itemName: item.name, quantity, sellPrice, newBalance: user.wallet }
    },
    async getInventory(userID, guildID) {
        const user = await findUser(userID, guildID)
        return user.inventory || []
    },
    async beg(userID, guildID) {
        const user = await findUser(userID, guildID)
        if (begcd - (Date.now() - user.beg) > 0) return { cd: true, cdL: formatCooldown(begcd - (Date.now() - user.beg)) }
        user.beg = Date.now()
        if (Math.random() > 0.4) {
            const amount = Math.floor(Math.random() * 300) + 50
            user.wallet += amount
            await user.save()
            return { success: true, amount }
        }
        await user.save()
        return { success: false, amount: 0 }
    },
    async hunt(userID, guildID) {
        const user = await findUser(userID, guildID)
        if (huntcd - (Date.now() - user.hunt) > 0) return { cd: true, cdL: formatCooldown(huntcd - (Date.now() - user.hunt)) }
        user.hunt = Date.now()
        const amount = Math.floor(Math.random() * 800) + 200
        user.wallet += amount
        await user.save()
        return { amount }
    },
    async mine(userID, guildID) {
        const user = await findUser(userID, guildID)
        if (minecd - (Date.now() - user.mine) > 0) return { cd: true, cdL: formatCooldown(minecd - (Date.now() - user.mine)) }
        user.mine = Date.now()
        const amount = Math.floor(Math.random() * 1200) + 300
        user.wallet += amount
        await user.save()
        return { amount }
    },
    async fish(userID, guildID) {
        const user = await findUser(userID, guildID)
        if (fishcd - (Date.now() - user.fish) > 0) return { cd: true, cdL: formatCooldown(fishcd - (Date.now() - user.fish)) }
        user.fish = Date.now()
        const amount = Math.floor(Math.random() * 600) + 100
        user.wallet += amount
        await user.save()
        return { amount }
    },
    async useItem(userID, guildID, itemName) {
        const user = await findUser(userID, guildID)
        const itemIndex = user.inventory.findIndex(i => i.name.toLowerCase() === itemName.toLowerCase())
        if (itemIndex === -1) return { notfound: true }
        const item = user.inventory[itemIndex]
        item.quantity -= 1
        if (item.quantity <= 0) user.inventory.splice(itemIndex, 1)
        user.markModified('inventory')
        await user.save()
        return { item, effect: "You feel a sense of accomplishment.", remaining: item.quantity }
    },
    async giftItem(userID, guildID, targetID, itemName, quantity = 1) {
        const user = await findUser(userID, guildID)
        const target = await findUser(targetID, guildID)
        const itemIndex = user.inventory.findIndex(i => i.name.toLowerCase() === itemName.toLowerCase())
        if (itemIndex === -1) return { notfound: true }
        const itemToGift = user.inventory[itemIndex]
        if (itemToGift.quantity < quantity) return { insufficient: true }
        itemToGift.quantity -= quantity
        if (itemToGift.quantity <= 0) user.inventory.splice(itemIndex, 1)
        user.markModified('inventory')
        await user.save()
        const existingItem = target.inventory.find(i => i.name === itemToGift.name)
        if (existingItem) existingItem.quantity += quantity
        else target.inventory.push({ name: itemToGift.name, price: itemToGift.price, quantity, description: itemToGift.description })
        target.markModified('inventory')
        await target.save()
        return { item: itemToGift, quantity }
    },
    async getStreak(userID, guildID) {
        const user = await findUser(userID, guildID)
        return { count: user.dailyStreak || 0, bonus: Math.floor((user.dailyStreak || 0) * 5) }
    },
    async gamble(userID, guildID, amount) {
        const user = await findUser(userID, guildID)
        if (gamblecd - (Date.now() - user.gamble) > 0) return { cd: true, cdL: formatCooldown(gamblecd - (Date.now() - user.gamble)) }
        if (isNaN(amount) || amount <= 0) return { invalid: true }
        if (user.wallet < amount) return { insufficient: true }
        user.gamble = Date.now()
        if (Math.random() > 0.55) {
            user.wallet += parseInt(amount)
            await user.save()
            return { win: true, amount: parseInt(amount), newBalance: user.wallet }
        }
        user.wallet -= parseInt(amount)
        await user.save()
        return { win: false, amount: parseInt(amount), newBalance: user.wallet }
    },
    async coinflip(userID, guildID, choice, amount) {
        const user = await findUser(userID, guildID)
        if (coincd - (Date.now() - user.coinflip) > 0) return { cd: true, cdL: formatCooldown(coincd - (Date.now() - user.coinflip)) }
        if (isNaN(amount) || amount <= 0) return { invalid: true }
        if (user.wallet < amount) return { insufficient: true }
        const validChoice = choice.toLowerCase()
        if (validChoice !== 'heads' && validChoice !== 'tails') return { invalidChoice: true }
        user.coinflip = Date.now()
        const result = Math.random() < 0.5 ? 'heads' : 'tails'
        if (result === validChoice) {
            user.wallet += parseInt(amount)
            await user.save()
            return { win: true, result, amount: parseInt(amount), newBalance: user.wallet }
        }
        user.wallet -= parseInt(amount)
        await user.save()
        return { win: false, result, amount: parseInt(amount), newBalance: user.wallet }
    }
}
