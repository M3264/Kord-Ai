const { Sequelize, DataTypes   } = require('sequelize')
const path = require('path')

const sequelize = new Sequelize({
  dialect: 'sqlite',
  storage: path.join(__dirname, '../store/database.sqlite'),
  logging: false,
})
const mdb = sequelize.define('mdb', {
  key: { type: DataTypes.STRING, allowNull: false, unique: true },
  value: { type: DataTypes.TEXT, allowNull: false }
})
async function initDB() {
  await sequelize.sync()
}
initDB()

module.exports = { mdb, sequelize   }