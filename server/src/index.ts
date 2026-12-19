import { createApp } from './app.js'
import { pool } from './lib/db.js'

const host = process.env.HOST ?? '127.0.0.1'
const port = Number(process.env.PORT ?? 5000)
const server = createApp().listen(port, host, () => {
  console.log(`Dharti Ops API listening at http://${host}:${port}`)
})

function stop() {
  server.close(() => void pool.end())
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
