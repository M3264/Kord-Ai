const wordChainGames = {}

class WordChainGame {
  constructor() {
    this.player1 = ''
    this.player2 = ''
    this.currentPlayer = ''
    this.previousWord = ''
    this.wordChain = ''
    this.wordsCount = 0
    this.wordLength = 4
    this.longestWordBy = 'There\'s No Word yet'
    this.gameStatus = false
    this.botPlayer = false
    this.wrongAttempts = {}
    this.maxAttempts = 5
    this.turnTimeLimit = 45
    this.turnStartTime = 0
    this.currentRemTime = 45
    this.turnIntervalId = null
  }

  stopTurn() {
    clearInterval(this.turnIntervalId)
  }

  async wait(seconds) {
    await new Promise(r => setTimeout(r, seconds * 1000))
    this.botPlayer = false
  }

  async startTurn(m) {
    this.turnIntervalId = setInterval(async () => {
      const elapsed = Math.floor((Date.now() - this.turnStartTime) / 1000)
      this.currentRemTime = this.turnTimeLimit - elapsed

      if (this.currentRemTime === 0 && this.gameStatus) {
        this.botPlayer = true
        if (this.wordsCount !== 0 && this.player1 && this.player2) {
          await m.send(`*_Damn, Time's up!_*\n_@${this.currentPlayer.split('@')[0]} Lost Game..._`, {
            mentions: [this.currentPlayer]
          })
          this.currentPlayer = this.currentPlayer === this.player1 ? this.player2 : this.player1
          let info = `@${this.currentPlayer.split('@')[0]} Won The Game.\nWrong Attempt By Player: ${this.wrongAttempts[this.currentPlayer]}\n\n*Game Information*\n\nTotal Chain Words: ${this.wordsCount}\n${this.longestWordBy}\n*_Chain Started From:_* ${this.wordChain}`
          await m.send(info, { mentions: [this.currentPlayer] })
        } else if (this.wordsCount === 0 && this.player1 && this.player2) {
          await m.bot.sendMessage(m.chat, {
            text: `*WCG Session Terminated,*\nPlayer1 @${this.player1.split('@')[0]} and Player2 @${this.player2.split('@')[0]} didn't make any move yet.`,
            mentions: [this.player1, this.player2]
          })
        } else {
          await m.bot.sendMessage(m.chat, {
            text: `*WCG Session Expired,*\n_One Player Still Missing_`
          })
        }
        this.stopTurn()
        delete wordChainGames[m.chat]
      } else if (this.currentRemTime === 10) {
        this.botPlayer = true
        if (this.player1 && this.player2) {
          let msg = `*Reminder: Game Terminates After ${this.currentRemTime}s*\n\n@${this.currentPlayer.split('@')[0]}'s Turn\nMake sure your word starts with *${this.previousWord.slice(-1)}* and has at least *${this.wordLength}* letters\nYou still have *${this.currentRemTime}s*`
          await m.send(msg, { mentions: [this.currentPlayer] })
        }
        this.wait(1)
      }
    }, 1000)
  }
}

module.exports = { WordChainGame   }