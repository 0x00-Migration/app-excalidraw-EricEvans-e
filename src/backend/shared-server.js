import {connect as connectSocket} from 'node:net'
import {createServer, request as httpRequest} from 'node:http'
import {lstat, mkdir, unlink} from 'node:fs/promises'
import {dirname} from 'node:path'

const START_TIMEOUT_MS = 10000
const SOCKET_MAX_BYTES = 107

function isMissing(error) {
  return error?.code === 'ENOENT'
}

function waitForListen(server, address) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off('listening', onListening)
      reject(error)
    }
    const onListening = () => {
      server.off('error', onError)
      resolve()
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(address)
  })
}

function probeSocket(socketPath, timeout = 500) {
  return new Promise((resolve) => {
    const socket = connectSocket(socketPath)
    let finished = false
    const finish = (ready) => {
      if (finished) return
      finished = true
      socket.destroy()
      resolve(ready)
    }
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
    socket.setTimeout(timeout, () => finish(false))
  })
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForSocket(socketPath, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await probeSocket(socketPath)) return true
    await sleep(50)
  }
  return false
}

function closeUnstarted(service) {
  return service.close().catch((error) => {
    if (error.code !== 'ERR_SERVER_NOT_RUNNING') throw error
  })
}

function serializeUpgrade(request) {
  let text = `${request.method} ${request.url} HTTP/${request.httpVersion}\r\n`
  for (let index = 0; index < request.rawHeaders.length; index += 2) {
    text += `${request.rawHeaders[index]}: ${request.rawHeaders[index + 1]}\r\n`
  }
  return `${text}\r\n`
}

export function createSharedFrontend({socketPath, port, createService}) {
  if (typeof socketPath !== 'string' || !socketPath.startsWith('/')) {
    if (process.platform !== 'win32' || !socketPath.startsWith('\\\\.\\pipe\\')) {
      throw new TypeError('A local socket path is required for the shared Excalidraw service')
    }
  }
  if (process.platform !== 'win32' && Buffer.byteLength(socketPath) > SOCKET_MAX_BYTES) {
    throw new RangeError('The Excalidraw shared service socket path is too long')
  }
  if (typeof createService !== 'function') {
    throw new TypeError('createService must return an Excalidraw HTTP and Socket.IO server')
  }

  let frontendServer
  let localService
  let serviceStart
  let closing = false
  const frontendSockets = new Set()

  async function prepareSocketDirectory() {
    if (process.platform === 'win32') return
    const directory = dirname(socketPath)
    await mkdir(directory, {mode: 0o700, recursive: true})
    const entry = await lstat(directory)
    if (!entry.isDirectory() || entry.isSymbolicLink()) {
      throw new Error('The shared Excalidraw service directory must be a real directory')
    }
  }

  async function takeOverStaleSocket() {
    if (process.platform === 'win32') return false
    const entry = await lstat(socketPath).catch((error) => {
      if (isMissing(error)) return null
      throw error
    })
    if (!entry) return false
    if (!entry.isSocket()) {
      throw new Error('The Excalidraw shared service path is not a socket')
    }
    if (await probeSocket(socketPath, 150)) return false
    if (await waitForSocket(socketPath, 300)) return false
    await unlink(socketPath)
    return true
  }

  async function ensureService() {
    if (closing) throw new Error('The Excalidraw backend is closing')
    if (await probeSocket(socketPath)) return
    if (serviceStart) return serviceStart

    serviceStart = (async () => {
      await prepareSocketDirectory()
      if (await probeSocket(socketPath)) return

      for (let attempt = 0; attempt < 2; attempt += 1) {
        const service = createService()
        try {
          await waitForListen(service.server, socketPath)
          localService = service
          return
        } catch (error) {
          await closeUnstarted(service)
          if (error.code !== 'EADDRINUSE') throw error
          if (await waitForSocket(socketPath, START_TIMEOUT_MS)) return
          if (attempt === 0 && await takeOverStaleSocket()) continue
          throw new Error(`The shared Excalidraw service did not become ready at ${socketPath}`)
        }
      }
    })().finally(() => {
      serviceStart = undefined
    })

    return serviceStart
  }

  function forwardHttp(request, response) {
    void (async () => {
      try {
        await ensureService()
      } catch (error) {
        console.error('Excalidraw shared service failed to start:', error)
        if (!response.destroyed && !response.headersSent) {
          response.writeHead(503, {'Content-Type': 'application/json; charset=utf-8'})
          response.end(JSON.stringify({error: 'Excalidraw service is starting'}))
        }
        return
      }

      if (response.destroyed) return
      const upstream = httpRequest({
        socketPath,
        path: request.url,
        method: request.method,
        headers: request.headers,
        agent: false,
      }, (upstreamResponse) => {
        response.writeHead(upstreamResponse.statusCode, upstreamResponse.headers)
        upstreamResponse.on('error', (error) => response.destroy(error))
        upstreamResponse.pipe(response)
      })
      upstream.on('error', (error) => {
        if (!response.destroyed && !response.headersSent) {
          response.writeHead(503, {'Content-Type': 'application/json; charset=utf-8'})
          response.end(JSON.stringify({error: 'Excalidraw service is restarting'}))
        } else if (!response.destroyed) {
          response.destroy(error)
        }
      })
      response.once('close', () => upstream.destroy())
      request.pipe(upstream)
    })()
  }

  function forwardUpgrade(request, client, head) {
    void (async () => {
      try {
        await ensureService()
      } catch {
        client.destroy()
        return
      }

      const upstream = connectSocket(socketPath)
      upstream.once('connect', () => {
        upstream.write(serializeUpgrade(request))
        if (head.length) upstream.write(head)
        client.pipe(upstream)
        upstream.pipe(client)
      })
      upstream.on('error', () => client.destroy())
      client.on('error', () => upstream.destroy())
      client.once('close', () => upstream.destroy())
    })()
  }

  async function listen() {
    if (frontendServer?.listening) return frontendServer.address()
    frontendServer = createServer(forwardHttp)
    frontendServer.on('connection', (socket) => {
      frontendSockets.add(socket)
      socket.once('close', () => frontendSockets.delete(socket))
    })
    frontendServer.on('upgrade', forwardUpgrade)
    await waitForListen(frontendServer, port)
    return frontendServer.address()
  }

  async function close() {
    closing = true
    if (frontendServer?.listening) {
      frontendServer.closeAllConnections()
      for (const socket of frontendSockets) socket.destroy()
      await new Promise((resolve, reject) => frontendServer.close((error) => error ? reject(error) : resolve()))
    }
    if (localService) {
      await localService.close()
      localService = undefined
    }
  }

  return {listen, close, ensureService}
}
