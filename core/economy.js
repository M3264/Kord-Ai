const mongoose = require('mongoose')

const economySchema = new mongoose.Schema({
  userID: { type: String, required: true },
  guildID: { type: String, required: true },
  wallet: { type: Number, default: 0 },
  bank: { type: Number, default: 0 },
  bankCapacity: { type: Number, default: 2500 },
  inventory: { type: Array, default: [] },

  daily: { type: Number, default: 0 },
  work: { type: Number, default: 0 },
  rob: { type: Number, default: 0 },
  crime: { type: Number, default: 0 },
  slots: { type: Number, default: 0 },
  beg: { type: Number, default: 0 },
  hunt: { type: Number, default: 0 },
  mine: { type: Number, default: 0 },
  fish: { type: Number, default: 0 },
  gamble: { type: Number, default: 0 },
  coinflip: { type: Number, default: 0 },
  heist: { type: Number, default: 0 },
  blackjack: { type: Number, default: 0 },
  dice: { type: Number, default: 0 },
  rps: { type: Number, default: 0 },

  dailyStreak: { type: Number, default: 0 },
  loan: { type: Object, default: { amount: 0, lastTaken: 0 } }
})

module.exports = mongoose.models.EconomyUser || mongoose.model('EconomyUser', economySchema)