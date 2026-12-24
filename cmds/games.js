const { kord, isAdmin, prefix, TicTacToe, WCG, wtype } = require("../core")

kord({
  cmd: "delttt",
  desc: "delete TicTacToe running game.",
  fromMe: wtype,
  type: "game",
}, async (m) => {
  try {
  global.tictactoe = global.tictactoe || {}
  let found = Object.values(global.tictactoe).find(room => room.id.startsWith("tictactoe"))
  if (found) {
    delete global.tictactoe[found.id]
    return m.send("_Successfully Deleted running TicTacToe game._")
  } else {
    return m.send("No TicTacToe game🎮 is running.")
  }
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
  cmd: "ttt",
  desc: "Play TicTacToe",
  fromMe: wtype,
  type: "game"
}, async (m, text) => {
  try {
  global.tictactoe = global.tictactoe || {}
  let active = Object.values(global.tictactoe).find(room => room.id.startsWith("tictactoe") && [room.game.playerX, room.game.playerO].includes(m.sender))
  if (active) return m.send("_You're still in the game_")
  let room = Object.values(global.tictactoe).find(room => room.state === "WAITING" && (text ? room.name === text : true))
  if (room) {
    room.o = m.chat
    room.game.playerO = m.mentionedJid[0] || m.sender
    room.state = "PLAYING"
    let arr = room.game.render().map(v => ({
      X: "❌", O: "⭕", 1: "1️⃣", 2: "2️⃣", 3: "3️⃣", 4: "4️⃣", 5: "5️⃣", 6: "6️⃣", 7: "7️⃣", 8: "8️⃣", 9: "9️⃣"
    }[v]))
    let str = `*🎮 TicTacToe Game Started!*\n\n${arr.slice(0,3).join("")}\n${arr.slice(3,6).join("")}\n${arr.slice(6).join("")}\n\n*Current turn:* @${room.game.currentTurn.split("@")[0]}\n\n*How to play:* Type numbers 1-9 to place your mark\n*Surrender:* Type "give up" or "surrender"`
    let mentions = [room.game.playerX, room.game.playerO, room.game.currentTurn]
    return await m.send(str, { mentions, quoted: m })
  } else {
    room = {
      id: "tictactoe-" + +new Date(),
      x: m.chat,
      o: "",
      game: new TicTacToe(m.sender, "o"),
      state: "WAITING"
    }
    if (text) room.name = text
    let waitMsg = `*🎮 TicTacToe Game Created!*\n\n*Player 1:* @${m.sender.split("@")[0]} ❌\n\n*Waiting for Player 2...*\n\n*How to join:*\n• Type "${prefix}ttt" to join\n• Type "join" to join this game\n• Mention someone to invite them`
    m.send(waitMsg, { mentions: [m.sender] })
    global.tictactoe[room.id] = room
  }
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
  on: "text",
  fromMe: false
}, async (m, text) => {
  try {
  global.tictactoe = global.tictactoe || {}
  
  let waitingRoom = Object.values(global.tictactoe).find(room => 
    room.state === "WAITING" && room.x === m.chat
  )
  
  if (waitingRoom && text.toLowerCase() === "join" && m.sender !== waitingRoom.game.playerX) {
    waitingRoom.o = m.chat
    waitingRoom.game.playerO = m.sender
    waitingRoom.state = "PLAYING"
    let arr = waitingRoom.game.render().map(v => ({
      X: "❌", O: "⭕", 1: "1️⃣", 2: "2️⃣", 3: "3️⃣", 4: "4️⃣", 5: "5️⃣", 6: "6️⃣", 7: "7️⃣", 8: "8️⃣", 9: "9️⃣"
    }[v]))
    let str = `*🎮 TicTacToe Game Started!*\n\n${arr.slice(0,3).join("")}\n${arr.slice(3,6).join("")}\n${arr.slice(6).join("")}\n\n*Current turn:* @${waitingRoom.game.currentTurn.split("@")[0]}\n\n*How to play:* Type numbers 1-9 to place your mark\n*Surrender:* Type "give up" or "surrender"`
    let mentions = [waitingRoom.game.playerX, waitingRoom.game.playerO, waitingRoom.game.currentTurn]
    return await m.send(str, { mentions })
  }
  
  let room = Object.values(global.tictactoe).find(room =>
    room.id && room.game && room.state &&
    room.id.startsWith("tictactoe") &&
    [room.game.playerX, room.game.playerO].includes(m.sender) &&
    room.state == "PLAYING"
  )
  if (!room) return
  let ok, isWin = false, isTie = false, isSurrender = false
  if (!/^([1-9]|(me)?give_up|surr?ender|off|skip)$/i.test(text)) return
  isSurrender = !/^[1-9]$/.test(text)
  if (m.sender !== room.game.currentTurn && !isSurrender) return
  if (!isSurrender && 1 > (ok = room.game.turn(m.sender === room.game.playerO, parseInt(text) - 1))) {
    return m.send({
      "-3": "The game is over",
      "-2": "Invalid",
      "-1": "_Invalid Position_",
      0: "_Invalid Position_"
    }[ok])
  }
  if (m.sender === room.game.winner) isWin = true
  else if (room.game.board === 511) isTie = true
  if (isSurrender) {
    room.game._currentTurn = m.sender === room.game.playerX
    isWin = true
  }
  let arr = room.game.render().map(v => ({
    X: "❌", O: "⭕", 1: "1️⃣", 2: "2️⃣", 3: "3️⃣", 4: "4️⃣", 5: "5️⃣", 6: "6️⃣", 7: "7️⃣", 8: "8️⃣", 9: "9️⃣"
  }[v]))
  let winner = isSurrender ? room.game.currentTurn : room.game.winner
  let str = `Room ID: ${room.id}\n\n${arr.slice(0,3).join("")}\n${arr.slice(3,6).join("")}\n${arr.slice(6).join("")}\n\n${
    isWin ? `🎉 @${winner.split("@")[0]} Won !` :
    isTie ? `🤝 Tie Game!` :
    `*Current Turn:* ${["❌", "⭕"][1 * room.game._currentTurn]} @${room.game.currentTurn.split("@")[0]}`
  }\n❌: @${room.game.playerX.split("@")[0]}\n⭕: @${room.game.playerO.split("@")[0]}`
  let side = (room.game._currentTurn ^ isSurrender) ? "x" : "o"
  if (room[side] !== m.chat) room[side] = m.chat
  let mentions = [room.game.playerX, room.game.playerO, winner || room.game.currentTurn]
  await m.send(str, { mentions, quoted: m })
  if (isWin || isTie) delete global.tictactoe[room.id]
  } catch (e) {
    console.log("ttt error", e)
  }
})

const wordChainGames = {}
let validWords = new Set()
const messageProcessed = new Set()

const DIFFICULTY_SETTINGS = {
  easy: {
    label: '🟢 EASY',
    startLength: 3,
    maxWordLength: 9,
    wordLengthIncrement: 5,
    maxAttempts: 7,
    turnTimeLimitMin: 50,
    turnTimeLimitMax: 70,
    description: 'Start at 3 letters → max 9 | +1 every 5 words | 50–70s turns | 7 attempts'
  },
  medium: {
    label: '🟡 MEDIUM',
    startLength: 4,
    maxWordLength: 12,
    wordLengthIncrement: 3,
    maxAttempts: 5,
    turnTimeLimitMin: 30,
    turnTimeLimitMax: 50,
    description: 'Start at 4 letters → max 12 | +1 every 3 words | 30–50s turns | 5 attempts'
  },
  hard: {
    label: '🔴 HARD',
    startLength: 5,
    maxWordLength: 15,
    wordLengthIncrement: 2,
    maxAttempts: 3,
    turnTimeLimitMin: 20,
    turnTimeLimitMax: 35,
    description: 'Start at 5 letters → max 15 | +1 every 2 words | 20–35s turns | 3 attempts'
  }
}

async function initWords() {
  try {
    const { default: wordList } = await import('word-list')
    const fs = await import('fs')
    const wordListContent = fs.readFileSync(wordList, 'utf8')
    validWords = new Set(wordListContent.split('\n').map(word => word.trim().toLowerCase()).filter(word => word.length > 0))
    console.log(`Loaded ${validWords.size} words`)
  } catch (error) {
    console.log('word-list package not found. Install it with: npm install word-list')
    validWords = null
  }
}

function clearWords() {
  validWords = new Set()
}

class WordChainGame {
  constructor(difficulty = 'medium') {
    this.difficulty = difficulty
    const cfg = DIFFICULTY_SETTINGS[difficulty]

    this.players = []
    this.currentPlayerIndex = 0
    this.previousWord = ''
    this.wordChain = ''
    this.wordsCount = 0
    this.wordLength = cfg.startLength
    this.maxWordLength = cfg.maxWordLength
    this.wordLengthIncrement = cfg.wordLengthIncrement
    this.maxAttempts = cfg.maxAttempts
    this.turnTimeLimitMin = cfg.turnTimeLimitMin
    this.turnTimeLimitMax = cfg.turnTimeLimitMax

    this.longestWordBy = 'No longest word yet'
    this.gameStatus = false
    this.waitingForPlayers = false
    this.botPlayer = false
    this.wrongAttempts = {}
    this.turnTimeLimit = cfg.turnTimeLimitMin
    this.turnStartTime = 0
    this.currentRemTime = cfg.turnTimeLimitMin
    this.turnIntervalId = null
    this.waitingTimeoutId = null
    this.validWords = validWords
    this.processingTurn = false
    this.gameEnded = false
    this.finalWarningShown = false
  }

  get currentPlayer() {
    return this.players[this.currentPlayerIndex]
  }

  nextPlayer() {
    this.currentPlayerIndex = (this.currentPlayerIndex + 1) % this.players.length
  }

  stopTurn() {
    if (this.turnIntervalId) {
      clearInterval(this.turnIntervalId)
      this.turnIntervalId = null
    }
    if (this.waitingTimeoutId) {
      clearTimeout(this.waitingTimeoutId)
      this.waitingTimeoutId = null
    }
  }

  async wait(seconds) {
    await new Promise(r => setTimeout(r, seconds * 1000))
    this.botPlayer = false
  }

  getRandomLetter() {
    const alphabet = 'abcdefghijklmnopqrstuvwxyz'
    return alphabet[Math.floor(Math.random() * alphabet.length)]
  }

  randomTurnTime() {
    return Math.floor(Math.random() * (this.turnTimeLimitMax - this.turnTimeLimitMin + 1)) + this.turnTimeLimitMin
  }

  async startWaitingTimer(m) {
    this.waitingTimeoutId = setTimeout(async () => {
      if (this.gameEnded) return
      if (this.players.length >= 2) {
        await this.startGame(m)
      } else {
        await m.send('```❌ Not Enough Players```\n\nNeed at least 2 players to start the game')
        this.gameEnded = true
        delete wordChainGames[m.chat]
      }
    }, 30000)
  }

  async startGame(m) {
    if (this.gameEnded) return
    this.stopTurn()
    this.gameStatus = true
    this.waitingForPlayers = false
    this.botPlayer = true
    this.turnStartTime = Date.now()
    this.finalWarningShown = false

    this.players.forEach(player => {
      this.wrongAttempts[player] = 0
    })

    this.previousWord = this.getRandomLetter()
    this.wordChain = this.previousWord
    this.currentPlayerIndex = 0
    this.turnTimeLimit = this.randomTurnTime()

    const cfg = DIFFICULTY_SETTINGS[this.difficulty]
    const playerList = this.players.map((p, i) => `${i + 1}. @${p.split('@')[0]}`).join('\n')

    await m.send(`\`\`\`🚀 WORD CHAIN GAME STARTED!\`\`\`

${cfg.label} MODE

👥 *Players (${this.players.length}):*
${playerList}

🎯 *Current Turn:* @${this.currentPlayer.split('@')[0]}

📝 *Start with:* "${this.previousWord}"
📏 *Min length:* ${this.wordLength} letters
⏱️ *Time limit:* ${this.turnTimeLimit}s

📊 *Difficulty Rules:*
${cfg.description}

🔥 *General Rules:*
• Must start with last letter of previous word
• Only single words allowed
• Max ${this.maxAttempts} wrong attempts per player

_Let the word battle begin!_`, {
      mentions: this.players
    })

    this.startTurn(m)
    await this.wait(2)
  }

  async startTurn(m) {
    if (this.gameEnded) return
    this.finalWarningShown = false

    if (this.turnIntervalId) {
      clearInterval(this.turnIntervalId)
      this.turnIntervalId = null
    }

    this.turnIntervalId = setInterval(async () => {
      if (this.gameEnded) {
        this.stopTurn()
        return
      }

      const elapsed = Math.floor((Date.now() - this.turnStartTime) / 1000)
      this.currentRemTime = this.turnTimeLimit - elapsed

      if (this.currentRemTime <= 0 && this.gameStatus && !this.processingTurn) {
        this.processingTurn = true
        this.botPlayer = true

        if (this.players.length >= 2) {
          await m.send(`\`\`\`⏰ TIME'S UP!\`\`\`

@${this.currentPlayer.split('@')[0]} ran out of time...

*Game continues with remaining players*`, {
            mentions: [this.currentPlayer]
          })

          this.players.splice(this.currentPlayerIndex, 1)
          if (this.currentPlayerIndex >= this.players.length) {
            this.currentPlayerIndex = 0
          }

          if (this.players.length === 1) {
            await m.send(`\`\`\`🎉 GAME OVER!\`\`\`

🏆 *Winner:* @${this.players[0].split('@')[0]}

📊 *Final Statistics:*
• Total words: ${this.wordsCount}
• ${this.longestWordBy}
• Wrong attempts: ${this.wrongAttempts[this.players[0]] || 0}

🔗 *Chain:* ${this.wordChain}`, {
              mentions: [this.players[0]]
            })

            this.gameEnded = true
            this.stopTurn()
            clearWords()
            delete wordChainGames[m.chat]
            return
          }

          this.turnTimeLimit = this.randomTurnTime()
          this.turnStartTime = Date.now()
          this.processingTurn = false

          await m.send(`\`\`\`🎯 NEXT PLAYER'S TURN!\`\`\`

@${this.currentPlayer.split('@')[0]} - your turn!

📝 *Start with:* "${this.previousWord.slice(-1)}"
📏 *Min length:* ${this.wordLength} letters
⏱️ *Time limit:* ${this.turnTimeLimit}s

*Game continues!*`, {
            mentions: [this.currentPlayer]
          })

          this.startTurn(m)
        } else {
          await m.send(`\`\`\`❌ GAME TERMINATED\`\`\`

All players were inactive`)
          this.gameEnded = true
          this.stopTurn()
          clearWords()
          delete wordChainGames[m.chat]
        }
      } else if (this.currentRemTime === 10 && this.gameStatus && !this.processingTurn && !this.finalWarningShown) {
        this.finalWarningShown = true
        this.botPlayer = true
        if (this.players.length >= 2) {
          await m.send(`\`\`\`⚠️ FINAL WARNING!\`\`\`

@${this.currentPlayer.split('@')[0]} - *10 seconds left!*

📝 Start with: "${this.previousWord.slice(-1)}"
📏 Min length: ${this.wordLength} letters`, {
            mentions: [this.currentPlayer]
          })
        }
        await this.wait(1)
      }
    }, 1000)
  }
}

kord({
  cmd: 'wcg',
  desc: 'start a Word Chain Game',
  fromMe: wtype,
  type: 'game'
}, async (m, text) => {
  try {
    if (m.isBot) return

    const chat = m.chat
    let game = wordChainGames[chat]

    if (text.startsWith('end') && game) {
      game.gameEnded = true
      game.stopTurn()
      clearWords()
      delete wordChainGames[chat]
      return await m.send(`\`\`\`🎮 GAME ENDED\`\`\`

Successfully terminated the game

_See you next time!_`)
    }

    if (text.startsWith('start') && game && game.waitingForPlayers) {
      if (game.players.length < 2) {
        return await m.send(`\`\`\`❌ NOT ENOUGH PLAYERS\`\`\`

Need at least 2 players to start the game`)
      }
      return await game.startGame(m)
    }

    if (game && game.gameStatus) {
      return await m.send(`\`\`\`⚠️ GAME ALREADY RUNNING\`\`\`

A game is currently in progress

🛑 Stop game: *${prefix}wcg end*`)
    }

    let difficulty = 'medium'
    const textLower = text.trim().toLowerCase()
    if (textLower === 'easy' || textLower.startsWith('easy ')) difficulty = 'easy'
    else if (textLower === 'hard' || textLower.startsWith('hard ')) difficulty = 'hard'
    else if (textLower === 'medium' || textLower.startsWith('medium ')) difficulty = 'medium'

    const opponent = m.quoted ? m.quoted.sender : m.mentionedJid ? m.mentionedJid[0] : false

    if (!game) {
      await initWords()
      game = new WordChainGame(difficulty)
      wordChainGames[chat] = game
    }

    if (!game.players.includes(m.sender)) {
      if (game.players.length >= 5) {
        return await m.send(`\`\`\`🚫 ROOM FULL\`\`\`

Maximum 5 players allowed per game`)
      }

      game.players.push(m.sender)

      if (opponent && opponent !== m.sender && !game.players.includes(opponent)) {
        if (game.players.length >= 5) {
          return await m.send(`\`\`\`🚫 ROOM FULL\`\`\`

Maximum 5 players allowed per game`)
        }
        game.players.push(opponent)
      }
    }

    const cfg = DIFFICULTY_SETTINGS[game.difficulty]

    if (game.players.length === 1) {
      game.waitingForPlayers = true
      game.startWaitingTimer(m)
      return await m.send(`\`\`\`🎮 WORD CHAIN GAME\`\`\`

${cfg.label} MODE

👤 *Player:* @${game.players[0].split('@')[0]}

📊 *Difficulty:*
${cfg.description}

⏳ *Waiting for more players...*

🎯 Type *${prefix}wcg* or *"join"* to join (max 5 players)
🚀 Type *${prefix}wcg start* to start with current players
⏱️ *Auto-start in 30 seconds* if 2+ players`, {
        mentions: game.players
      })
    } else {
      const playerList = game.players.map((p, i) => `${i + 1}. @${p.split('@')[0]}`).join('\n')

      if (game.waitingForPlayers) {
        return await m.send(`\`\`\`🎮 PLAYERS UPDATED\`\`\`

${cfg.label} MODE

👥 *Current Players (${game.players.length}/5):*
${playerList}

🎯 Type *${prefix}wcg* or *"join"* to join
🚀 Type *${prefix}wcg start* to begin
⏱️ *Auto-start in a few seconds*`, {
          mentions: game.players
        })
      } else {
        return await game.startGame(m)
      }
    }
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
  cmd: 'delwcg',
  desc: 'delete running WCG game',
  fromMe: wtype,
  type: 'game'
}, async (m) => {
  try {
    if (m.isBot) return

    const chat = m.chat
    const game = wordChainGames[chat]
    const isOwner = m.isCreator || await isAdmin(m) || (game && game.players.includes(m.sender))

    if (!game) {
      return await m.send(`\`\`\`❌ NO ACTIVE GAME\`\`\`

No Word Chain game is running in this chat`)
    }

    if (!isOwner) {
      return await m.send(`\`\`\`🚫 ACCESS DENIED\`\`\`

Only participants or admins can delete the game`)
    }

    game.gameEnded = true
    game.stopTurn()
    clearWords()
    delete wordChainGames[chat]

    return await m.send(`\`\`\`🗑️ GAME DELETED\`\`\`

*Room:* wcg-${chat.split('@')[0]}

${game.wordsCount ? `📊 *Final Stats:*
• Total words: ${game.wordsCount}
• ${game.longestWordBy}
• Chain: ${game.wordChain}` : ''}`)
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

kord({
  on: 'text',
  fromMe: false
}, async (m, text) => {
  try {
    if (m.isBot) return

    const chat = m.chat
    const game = wordChainGames[chat]
    const sender = m.sender
    const message = text.trim().toLowerCase()

    const messageId = `${sender}-${Date.now()}-${text}`
    if (messageProcessed.has(messageId)) return
    messageProcessed.add(messageId)

    setTimeout(() => messageProcessed.delete(messageId), 5000)

    if (game && game.waitingForPlayers && message == 'join') {
      if (game.players.includes(sender)) {
        return await m.send(`\`\`\`✅ ALREADY JOINED\`\`\`

You're already in the game!`)
      }

      if (game.players.length >= 5) {
        return await m.send(`\`\`\`🚫 ROOM FULL\`\`\`

Maximum 5 players allowed per game`)
      }

      game.players.push(sender)
      const playerList = game.players.map((p, i) => `${i + 1}. @${p.split('@')[0]}`).join('\n')
      const cfg = DIFFICULTY_SETTINGS[game.difficulty]

      return await m.send(`\`\`\`🎮 PLAYER JOINED\`\`\`

${cfg.label} MODE

👥 *Current Players (${game.players.length}/5):*
${playerList}

🎯 Type *"join"* to join
🚀 Type *${prefix}wcg start* to begin
⏱️ *Auto-start soon*`, {
        mentions: game.players
      })
    }

    if (!game || !game.gameStatus || game.currentPlayer !== sender || !text || game.botPlayer || game.processingTurn || game.gameEnded) return

    game.processingTurn = true
    const inputWords = text.trim().split(/\s+/)

    if (inputWords.length > 1) {
      game.processingTurn = false
      return await m.send(`\`\`\`❌ MULTIPLE WORDS NOT ALLOWED\`\`\`

Please use only single words

@${game.currentPlayer.split('@')[0]}'s turn continues
⏱️ *Time left:* ${game.currentRemTime}s`, {
        mentions: [game.currentPlayer]
      })
    }

    const word = inputWords[0].toLowerCase()

    if (word.length >= game.wordLength && word[0] === game.previousWord.slice(-1)) {
      const verifyMsg = await m.send(`\`\`\`🔍 VERIFYING WORD...\`\`\``)

      if (!game.validWords || !game.validWords.has(word)) {
        await verifyMsg.edit(`\`\`\`❌ INVALID WORD\`\`\`

Word not found in dictionary`)

        game.wrongAttempts[sender] = (game.wrongAttempts[sender] || 0) + 1

        if (game.wrongAttempts[sender] >= game.maxAttempts) {
          game.players.splice(game.currentPlayerIndex, 1)
          if (game.currentPlayerIndex >= game.players.length) {
            game.currentPlayerIndex = 0
          }

          if (game.players.length === 1) {
            game.stopTurn()
            game.gameEnded = true
            clearWords()
            delete wordChainGames[chat]
            game.processingTurn = false
            return await m.send(`\`\`\`🎉 GAME OVER!\`\`\`

🏆 *Winner:* @${game.players[0].split('@')[0]}

💀 @${sender.split('@')[0]} exceeded max attempts (${game.wrongAttempts[sender]})

🔗 *Final chain:* ${game.wordChain}`, {
              mentions: [sender, game.players[0]]
            })
          } else {
            await m.send(`\`\`\`💀 PLAYER ELIMINATED!\`\`\`

@${sender.split('@')[0]} exceeded max attempts (${game.wrongAttempts[sender]})

*${game.players.length} players remaining*

🎯 *Current Turn:* @${game.currentPlayer.split('@')[0]}
📝 *Start with:* "${game.previousWord.slice(-1)}"
📏 *Min length:* ${game.wordLength} letters
⏱️ *Time limit:* ${game.turnTimeLimit}s`, {
              mentions: [sender, game.currentPlayer]
            })
            game.turnTimeLimit = game.randomTurnTime()
            game.turnStartTime = Date.now()
            game.processingTurn = false
            game.startTurn(m)
            return
          }
        }

        game.processingTurn = false
        return await m.send(`\`\`\`❎ WORD REJECTED\`\`\`

*Reason:* Not a valid dictionary word
*Attempts left:* ${game.maxAttempts - game.wrongAttempts[sender]}

@${game.currentPlayer.split('@')[0]}'s turn continues
⏱️ *Time left:* ${game.currentRemTime}s`, {
          mentions: [game.currentPlayer]
        })
      }

      await verifyMsg.edit(`\`\`\`✅ WORD VERIFIED\`\`\``)

      if (word.length > (game.longestWordBy.includes('No longest') ? game.wordLength - 1 : parseInt(game.longestWordBy.match(/\((\d+)\)/)[1]))) {
        game.longestWordBy = `Longest word (${word.length}): "${word}" by @${sender.split('@')[0]}`
      }

      game.wordsCount++
      game.botPlayer = true
      game.stopTurn()
      game.previousWord = word
      game.wordChain += ` → ${word}`
      game.turnTimeLimit = game.randomTurnTime()

      if (game.wordsCount % game.wordLengthIncrement === 0 && game.wordLength < game.maxWordLength) {
        game.wordLength++
      }

      await m.react("✅")
      game.nextPlayer()

      const nextPlayerIndex = game.currentPlayerIndex < game.players.length - 1 ? game.currentPlayerIndex + 1 : 0
      const nextPlayer = game.players[nextPlayerIndex]

      const levelUp = (game.wordsCount % game.wordLengthIncrement === 0 && game.wordLength <= game.maxWordLength)
        ? `\n🔥 *Level Up!* Min length now: ${game.wordLength} letters` : ''

      const msg = `\`\`\`✅ WORD ACCEPTED!\`\`\`

🎯 *Current Turn:* @${game.currentPlayer.split('@')[0]}
⏭️ *Next:* @${nextPlayer.split('@')[0]}

📝 *Start with:* "${game.previousWord.slice(-1)}"
📏 *Min length:* ${game.wordLength} letters
⏱️ *Time limit:* ${game.turnTimeLimit}s
📊 *Total words:* ${game.wordsCount}${levelUp}`

      game.turnStartTime = Date.now()
      game.processingTurn = false
      game.startTurn(m)
      await game.wait(2)
      return await m.send(msg, { mentions: game.players })

    } else {
      game.botPlayer = true
      await m.react("❌")

      game.wrongAttempts[sender] = (game.wrongAttempts[sender] || 0) + 1

      if (game.wrongAttempts[sender] >= game.maxAttempts) {
        game.players.splice(game.currentPlayerIndex, 1)
        if (game.currentPlayerIndex >= game.players.length) {
          game.currentPlayerIndex = 0
        }

        if (game.players.length === 1) {
          game.stopTurn()
          game.gameEnded = true
          clearWords()
          delete wordChainGames[chat]
          game.processingTurn = false
          return await m.send(`\`\`\`🎉 GAME OVER!\`\`\`

🏆 *Winner:* @${game.players[0].split('@')[0]}

💀 @${sender.split('@')[0]} exceeded max attempts (${game.wrongAttempts[sender]})

🔗 *Final chain:* ${game.wordChain}`, {
            mentions: [sender, game.players[0]]
          })
        } else {
          await m.send(`\`\`\`💀 PLAYER ELIMINATED!\`\`\`

@${sender.split('@')[0]} exceeded max attempts (${game.wrongAttempts[sender]})

*${game.players.length} players remaining*

🎯 *Current Turn:* @${game.currentPlayer.split('@')[0]}
📝 *Start with:* "${game.previousWord.slice(-1)}"
📏 *Min length:* ${game.wordLength} letters
⏱️ *Time limit:* ${game.turnTimeLimit}s`, {
            mentions: [sender, game.currentPlayer]
          })
          game.turnTimeLimit = game.randomTurnTime()
          game.turnStartTime = Date.now()
          game.processingTurn = false
          game.startTurn(m)
          return
        }
      }

      const reason = word[0] !== game.previousWord.slice(-1)
        ? `Must start with "${game.previousWord.slice(-1)}"`
        : `Must be at least ${game.wordLength} letters`

      const msg = `\`\`\`❎ INVALID WORD\`\`\`

*Reason:* ${reason}
*Attempts left:* ${game.maxAttempts - game.wrongAttempts[sender]}

@${game.currentPlayer.split('@')[0]}'s turn continues
⏱️ *Time left:* ${game.currentRemTime}s

*Try again!*`

      game.processingTurn = false
      await game.wait(2)
      return await m.send(msg, { mentions: [game.currentPlayer] })
    }
  } catch (e) {
    console.log("wcg error", e)
  }
})

const wordleWords = "crane slate audio raise stair tread plant grape lemon mango peach berry melon apple bread chair table water light night sound music happy smile brave cloud storm river ocean beach forest desert island winter summer autumn spring flower garden market school friend family people animal monkey tiger zebra horse sheep goat chicken duck eagle shark whale snake frog bear wolf lion deer mouse rabbit turtle spider butterfly".split(" ").filter(w => w.length === 5)
const wordleExtra = "vivid jumbo quirk fjord glyph waltz quartz joker vexed waxy jiffy buzzy fuzzy jazzy dizzy fizzy hazy crazy sappy peppy nippy zippy gabby shabby crabby flabby snobby hobby lobby blimp clump plump trump stump grump thump chump slump flunk plunk trunk drunk shrug smug slug plug glug snug drug thug chug plug club grub scrub shrub blunt grunt stunt front brunt shunt blush flush plush slush crush brush thrush shush mush gush hush lush rush push bush cush tush".split(" ").filter(w => w.length === 5)
global.wordle = global.wordle || {}

kord({
  cmd: "wordle",
  desc: "wordle, guess the 5 letter word in 6 tries",
  fromMe: wtype,
  type: "game"
}, async (m, text) => {
  try {
    const t = (text || "").trim().toLowerCase()
    if (t === "end") {
      if (!global.wordle[m.chat]) return m.send("_No wordle running._")
      const w = global.wordle[m.chat].word
      delete global.wordle[m.chat]
      return m.send(`_Wordle ended. The word was *${w.toUpperCase()}*._`)
    }
    if (!global.wordle[m.chat]) {
      const pool = wordleWords.concat(wordleExtra)
      global.wordle[m.chat] = { word: pool[Math.floor(Math.random() * pool.length)], tries: [] }
      return m.send(`*🟩 Wordle started!*\n_Guess the 5-letter word in 6 tries. Anyone can guess: ${prefix}wordle crane_\n🟩 right spot · 🟨 wrong spot · ⬛ not in word`)
    }
    const g = global.wordle[m.chat]
    if (!t) return m.send(`*Wordle* — ${g.tries.length}/6 tries used\n${g.tries.map(x => x.grid + " " + x.guess.toUpperCase()).join("\n") || "_No guesses yet._"}`)
    if (!/^[a-z]{5}$/.test(t)) return m.send("_Guess must be a 5-letter word._")
    if (g.tries.some(x => x.guess === t)) return m.send("_Already guessed that._")
    const target = g.word.split("")
    const guess = t.split("")
    const marks = Array(5).fill("⬛")
    const used = Array(5).fill(false)
    for (let i = 0; i < 5; i++) if (guess[i] === target[i]) { marks[i] = "🟩"; used[i] = true }
    for (let i = 0; i < 5; i++) {
      if (marks[i] === "🟩") continue
      const j = target.findIndex((c, k) => c === guess[i] && !used[k])
      if (j >= 0) { marks[i] = "🟨"; used[j] = true }
    }
    g.tries.push({ guess: t, grid: marks.join("") })
    const board = g.tries.map(x => x.grid + " " + x.guess.toUpperCase()).join("\n")
    if (t === g.word) {
      const n = g.tries.length
      delete global.wordle[m.chat]
      return m.send(`🎉 @${m.sender.split("@")[0]} got it in ${n}/6!\n\n${board}`, { mentions: [m.sender] })
    }
    if (g.tries.length >= 6) {
      delete global.wordle[m.chat]
      return m.send(`💀 Out of tries! The word was *${g.word.toUpperCase()}*\n\n${board}`)
    }
    return m.send(`${board}\n_${6 - g.tries.length} tries left_`)
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})

global.c4 = global.c4 || {}
const c4Board = (g) => g.board.map(row => row.map(c => c === 1 ? "🔴" : c === 2 ? "🟡" : "⚪").join("")).join("\n") + "\n1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣"
const c4Win = (b, r, c, p) => {
  for (const [dr, dc] of [[0,1],[1,0],[1,1],[1,-1]]) {
    let n = 1
    for (const s of [1,-1]) {
      let i = r + dr * s, j = c + dc * s
      while (b[i]?.[j] === p) { n++; i += dr * s; j += dc * s }
    }
    if (n >= 4) return true
  }
  return false
}

kord({
  cmd: "c4|connect4",
  desc: "connect 4, drop with -c4 <1-7>",
  fromMe: wtype,
  type: "game"
}, async (m, text) => {
  try {
    const t = (text || "").trim().toLowerCase()
    let g = global.c4[m.chat]
    if (t === "end") {
      if (!g) return m.send("_No connect 4 game running._")
      delete global.c4[m.chat]
      return m.send("_Connect 4 ended._")
    }
    if (!g) {
      const opp = (m.mentionedJid || []).find(u => u !== m.sender)
      g = global.c4[m.chat] = { board: Array.from({ length: 6 }, () => Array(7).fill(0)), players: [m.sender, opp || null], turn: 0, moves: 0 }
      if (!opp) return m.send(`*🔴 Connect 4 created!*\n@${m.sender.split("@")[0]} is 🔴, waiting for 🟡.\n_Join with ${prefix}c4, or challenge directly: ${prefix}c4 @user_`, { mentions: [m.sender] })
      return m.send(`*🔴 Connect 4 started!*\n🔴 @${g.players[0].split("@")[0]} vs 🟡 @${g.players[1].split("@")[0]}\n\n${c4Board(g)}\n\n@${g.players[0].split("@")[0]}'s turn — drop with ${prefix}c4 <1-7>`, { mentions: g.players })
    }
    if (!g.players[1]) {
      if (m.sender === g.players[0]) return m.send("_Waiting for an opponent to join._")
      g.players[1] = m.sender
      return m.send(`*🔴 Connect 4 started!*\n🔴 @${g.players[0].split("@")[0]} vs 🟡 @${g.players[1].split("@")[0]}\n\n${c4Board(g)}\n\n@${g.players[0].split("@")[0]}'s turn — drop with ${prefix}c4 <1-7>`, { mentions: g.players })
    }
    const col = parseInt(t) - 1
    if (isNaN(col) || col < 0 || col > 6) return m.send(`${c4Board(g)}\n\n@${g.players[g.turn].split("@")[0]}'s turn — drop with ${prefix}c4 <1-7>`, { mentions: [g.players[g.turn]] })
    if (m.sender !== g.players[g.turn]) return m.send(`_Not your turn. @${g.players[g.turn].split("@")[0]} to play._`, { mentions: [g.players[g.turn]] })
    let row = -1
    for (let r = 5; r >= 0; r--) if (!g.board[r][col]) { row = r; break }
    if (row < 0) return m.send("_That column is full._")
    const p = g.turn + 1
    g.board[row][col] = p
    g.moves++
    if (c4Win(g.board, row, col, p)) {
      const winner = g.players[g.turn]
      const board = c4Board(g)
      delete global.c4[m.chat]
      return m.send(`${board}\n\n🏆 @${winner.split("@")[0]} wins Connect 4!`, { mentions: [winner] })
    }
    if (g.moves >= 42) {
      const board = c4Board(g)
      delete global.c4[m.chat]
      return m.send(`${board}\n\n🤝 Draw! Board full.`)
    }
    g.turn = 1 - g.turn
    return m.send(`${c4Board(g)}\n\n@${g.players[g.turn].split("@")[0]}'s turn`, { mentions: [g.players[g.turn]] })
  } catch (e) {
    console.log("cmd error", e)
    return await m.sendErr(e)
  }
})
