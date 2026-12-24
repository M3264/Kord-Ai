const { mdb   } = require('./db')

async function storeData(key, value) {
  try {
    await mdb.upsert({ key, value: JSON.stringify(value) })
    return true
  } catch (e) {
    console.log(e)
    return false
  }
}

async function getData(key) {
  try {
    const record = await mdb.findOne({ where: { key } })
    if (!record) return null
    let parsedValue = record.value
    while (typeof parsedValue === "string") {
      try {
        parsedValue = JSON.parse(parsedValue)
      } catch {
        break
      }
    }

    return parsedValue
  } catch (e) {
    console.log(e)
    return false
  }
}

async function getAllData() {
  try {
    const records = await mdb.findAll()
    return records.map(r => {
      let parsedValue = r.value
      while (typeof parsedValue === "string") {
        try {
          parsedValue = JSON.parse(parsedValue)
        } catch {
          break
        }
      }
      return { key: r.key, value: parsedValue }
    })
  } catch (e) {
    console.log(e)
    return false
  }
}

async function deleteData(key) {
  try {
    await mdb.destroy({ where: { key } })
    return true
  } catch (e) {
    console.log(e)
    return false
  }
}

module.exports = { storeData, getData, getAllData, deleteData   }