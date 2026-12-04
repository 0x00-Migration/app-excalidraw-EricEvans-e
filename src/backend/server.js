import express from 'express'
import { createServer } from 'node:http'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createApiRouter } from './routes.js'
import { createFileStorage } from './storage.js'
import { attachRoomRelay } from './room-relay.js'

export function createExcalidrawServer({ dataRoot = process.env.ACDE_APP_DATA } = {}) {
  const app = express()
  const storage = createFileStorage(dataRoot)
  app.get('/health', (_request, response) => response.json({ status: 'ok' }))
  app.use('/api', createApiRouter(storage))

  const server = createServer(app)
  const socketIO = attachRoomRelay(server)

  return {
    app,
    server,
    socketIO,
    close: () => new Promise((resolve, reject) => {
      socketIO.close((error) => (error ? reject(error) : resolve()))
    }),
  }
}

if (process.argv[1] && pathToFileURL(fileURLToPath(import.meta.url)).href === pathToFileURL(process.argv[1]).href) {
  const { server } = createExcalidrawServer()
  server.listen(Number(process.env.PORT || 9001))
}
