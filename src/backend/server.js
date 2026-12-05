import express from 'express'
import {createHash} from 'node:crypto'
import {lstatSync} from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createApiRouter } from './routes.js'
import { createFileStorage } from './storage.js'
import { attachRoomRelay } from './room-relay.js'
import {createSharedFrontend} from './shared-server.js'

function isRealDirectory(directory) {
  return lstatSync(directory, {throwIfNoEntry: false})?.isDirectory() ?? false
}

export function resolveRuntimeDataRoot(
  dataRoot,
  isMounted = isRealDirectory,
  platform = process.platform,
) {
  if (platform !== 'linux') return dataRoot
  // The Dopame desktop gives each window a private /apps mount. The app's
  // origin storage is mounted across windows and retained between launches.
  const appStorage = path.posix.join(dataRoot, '..', '..', 'storage', 'app-excalidraw')
  return isMounted(appStorage) ? path.posix.join(appStorage, 'collaboration') : dataRoot
}

export function resolveSharedServiceSocket(dataRoot, platform = process.platform) {
  const paths = platform === 'win32' ? path.win32 : path.posix
  if (typeof dataRoot !== 'string' || !paths.isAbsolute(dataRoot)) {
    throw new TypeError('ACDE_APP_DATA must be an absolute path')
  }
  if (platform === 'win32') {
    const identity = paths.resolve(dataRoot).toLowerCase()
    const digest = createHash('sha256').update(identity).digest('hex').slice(0, 32)
    return `\\\\.\\pipe\\excalidraw-${digest}`
  }
  return paths.join(paths.resolve(dataRoot), 'service', 'excalidraw.sock')
}

export function createExcalidrawServer({
  dataRoot = process.env.ACDE_APP_DATA,
  allowedOrigins,
} = {}) {
  const app = express()
  const storage = createFileStorage(dataRoot)
  const allowsOrigin = (origin) => !allowedOrigins || !origin || allowedOrigins.includes(origin)
  if (allowedOrigins) {
    app.use((request, response, next) => {
      const origin = request.get('Origin')
      response.vary('Origin')
      if (!allowsOrigin(origin)) return response.sendStatus(403)
      if (origin) {
        response.set('Access-Control-Allow-Origin', origin)
        response.set('Access-Control-Allow-Methods', 'GET, PUT, POST')
        response.set('Access-Control-Allow-Headers', 'Content-Type')
        if (request.method === 'OPTIONS') return response.status(204).end()
      }
      next()
    })
  }
  app.get('/health', (_request, response) => response.json({ status: 'ok' }))
  app.use('/api', createApiRouter(storage))

  const server = createServer(app)
  const socketIO = attachRoomRelay(server, allowedOrigins ? {allowedOrigins, allowsOrigin} : undefined)

  return {
    app,
    server,
    socketIO,
    close: () => new Promise((resolve, reject) => {
      socketIO.close((error) => (error ? reject(error) : resolve()))
    }),
  }
}

export function createExcalidrawBackend({
  dataRoot = process.env.ACDE_APP_DATA,
  port = Number(process.env.PORT || 9001),
  platform = process.platform,
} = {}) {
  if (platform === 'win32') {
    const service = createExcalidrawServer({dataRoot})
    return {
      server: service.server,
      close: () => new Promise((resolve, reject) => {
        service.socketIO.close((error) => error ? reject(error) : resolve())
      }),
    }
  }

  return createSharedFrontend({
    socketPath: resolveSharedServiceSocket(dataRoot, platform),
    port,
    createService: () => createExcalidrawServer({dataRoot}),
  })
}

if (process.argv[1] && pathToFileURL(fileURLToPath(import.meta.url)).href === pathToFileURL(process.argv[1]).href) {
  const dataRoot = process.env.ACDE_APP_DATA
  if (!dataRoot || !path.isAbsolute(dataRoot)) {
    throw new Error('ACDE_APP_DATA must be an absolute directory path')
  }
  const backend = createExcalidrawBackend({dataRoot: resolveRuntimeDataRoot(dataRoot)})
  const start = process.platform === 'win32'
    ? new Promise((resolve, reject) => {
        backend.server.once('error', reject)
        backend.server.listen(Number(process.env.PORT || 9001), resolve)
      })
    : backend.listen()
  start.catch((error) => {
    console.error('Excalidraw backend failed to listen:', error)
    process.exitCode = 1
  })
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.once(signal, () => {
      backend.close().catch((error) => {
        console.error('Excalidraw window backend failed to close:', error)
        process.exitCode = 1
      })
    })
  }
}
