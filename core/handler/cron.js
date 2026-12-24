const { getData, storeData } = require('../db')

class Scheduler {
    constructor() {
        this.tasks = new Map()
        this.timers = new Map()
        this.isInitialized = false
    }

    async init() {
        if (this.isInitialized) return
        
        await this.loadTasks()
        this.reschedule()
        this.cleanup()
        this.isInitialized = true
    }

    async loadTasks() {
        const saved = await getData("cron") || []
        saved.forEach(task => {
            this.tasks.set(task.id, {
                ...task,
                runAt: new Date(task.runAt)
            })
        })
    }

    reschedule() {
        for (const [id, task] of this.tasks) {
            const timeLeft = task.runAt.getTime() - Date.now()
            
            if (timeLeft <= 0) {
                if (task.repeat) {
                    this.fixOverdue(id, task)
                } else {
                    this.removeTask(id)
                }
            } else {
                this.scheduleTask(id)
            }
        }
    }

    fixOverdue(id, task) {
        if (typeof task.repeat === 'number') {
            while (task.runAt.getTime() <= Date.now()) {
                task.runAt = new Date(task.runAt.getTime() + task.repeat)
            }
            this.scheduleTask(id)
        } else {
            this.removeTask(id)
        }
    }

    cleanup() {
        const expired = []
        
        for (const [id, task] of this.tasks) {
            if (!task.repeat && task.runAt.getTime() < Date.now()) {
                expired.push(id)
            }
        }
        
        expired.forEach(id => this.removeTask(id))
    }

    async saveTasks() {
        const tasksArray = Array.from(this.tasks.values()).map(task => ({
            ...task,
            runAt: task.runAt.toISOString()
        }))
        await storeData("cron", tasksArray)
    }

    scheduleMessage(id, message, delay, repeat = false) {
        const runAt = new Date(Date.now() + delay)
        return this.addTask(id, 'message', { message }, runAt, repeat)
    }

    scheduleBioUpdate(id, bio, delay, repeat = false) {
        const runAt = new Date(Date.now() + delay)
        return this.addTask(id, 'bio', { bio }, runAt, repeat)
    }

    scheduleAction(id, action, data, delay, repeat = false) {
        const runAt = new Date(Date.now() + delay)
        return this.addTask(id, 'action', { action, data }, runAt, repeat)
    }

    scheduleDaily(id, type, data, hour = 9, minute = 0) {
        const now = new Date()
        const runAt = new Date()
        runAt.setHours(hour, minute, 0, 0)
        
        if (runAt <= now) {
            runAt.setDate(runAt.getDate() + 1)
        }

        return this.addTask(id, type, data, runAt, 24 * 60 * 60 * 1000)
    }

    scheduleWeekly(id, type, data, dayOfWeek = 1, hour = 9, minute = 0) {
        const now = new Date()
        const runAt = new Date()
        
        const daysUntil = (dayOfWeek - now.getDay() + 7) % 7
        runAt.setDate(now.getDate() + daysUntil)
        runAt.setHours(hour, minute, 0, 0)
        
        if (runAt <= now) {
            runAt.setDate(runAt.getDate() + 7)
        }

        return this.addTask(id, type, data, runAt, 7 * 24 * 60 * 60 * 1000)
    }

    addTask(id, type, data, runAt, repeat = false) {
        if (this.tasks.has(id)) {
            this.removeTask(id)
        }

        const task = {
            id,
            type,
            data,
            runAt,
            repeat,
            created: new Date()
        }

        this.tasks.set(id, task)
        
        if (this.isInitialized) {
            this.scheduleTask(id)
        }
        
        this.saveTasks()
        return task
    }

    scheduleTask(id) {
        const task = this.tasks.get(id)
        if (!task) return

        const delay = task.runAt.getTime() - Date.now()
        
        if (delay <= 0) {
            this.executeTask(id)
            return
        }

        const timer = setTimeout(() => {
            this.executeTask(id)
        }, delay)

        this.timers.set(id, timer)
    }

    async executeTask(id) {
        const task = this.tasks.get(id)
        if (!task) return

        this.timers.delete(id)

        try {
            switch (task.type) {
                case 'message':
                    await this.sendMessage(task.data.message)
                    break
                case 'bio':
                    await this.updateBio(task.data.bio)
                    break
                case 'action':
                    await this.executeAction(task.data.action, task.data.data)
                    break
            }

            if (task.repeat) {
                if (typeof task.repeat === 'number') {
                    task.runAt = new Date(Date.now() + task.repeat)
                    this.scheduleTask(id)
                } else {
                    this.removeTask(id)
                }
            } else {
                this.removeTask(id)
            }

            this.saveTasks()
        } catch (error) {
            console.error(`Task ${id} failed:`, error)
        }
    }

    async sendMessage(message) {
        console.log('Sending message:', message)
    }

    async updateBio(bio) {
        console.log('Updating bio to:', bio)
    }

    async executeAction(action, data) {
        console.log('Executing action:', action, 'with data:', data)
    }

    removeTask(id) {
        if (this.timers.has(id)) {
            clearTimeout(this.timers.get(id))
            this.timers.delete(id)
        }
        
        const removed = this.tasks.delete(id)
        if (removed) {
            this.saveTasks()
        }
        return removed
    }

    getTask(id) {
        return this.tasks.get(id)
    }

    getAllTasks() {
        return Array.from(this.tasks.values()).map(task => ({
            id: task.id,
            type: task.type,
            data: task.data,
            runAt: task.runAt,
            timeLeft: Math.max(0, task.runAt.getTime() - Date.now())
        }))
    }

    getUpcoming(limit = 5) {
        return this.getAllTasks()
            .sort((a, b) => a.runAt - b.runAt)
            .slice(0, limit)
    }

    clear() {
        this.timers.forEach(timer => clearTimeout(timer))
        this.timers.clear()
        this.tasks.clear()
        this.saveTasks()
    }
}

module.exports = { Scheduler }