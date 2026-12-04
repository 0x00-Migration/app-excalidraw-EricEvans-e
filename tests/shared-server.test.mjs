import assert from 'node:assert/strict'
import {mkdtemp, rm} from 'node:fs/promises'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {io as createClient} from 'socket.io-client'
import test from 'node:test'
import {createExcalidrawServer} from '../src/backend/server.js'
import {createSharedFrontend} from '../src/backend/shared-server.js'

function nextEvent(socket, name) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Timed out waiting for ${name}`)), 5000)
    socket.once(name, (...args) => {
      clearTimeout(timeout)
      resolve(args)
    })
  })
}

async function connect(url) {
  const socket = createClient(url, {
    path: '/api/socket.io',
    autoConnect: false,
    reconnection: false,
    transports: ['websocket'],
  })
  const connected = once(socket, 'connect')
  const initialized = nextEvent(socket, 'init-room')
  socket.connect()
  await Promise.all([connected, initialized])
  return socket
}

test('independent window backends share HTTP storage and Socket.IO through one app-data socket', {timeout: 20000}, async (t) => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'excalidraw-shared-backend-'))
  const socketPath = process.platform === 'win32'
    ? join('\\\\.\\pipe', `excalidraw-${process.pid}-${Date.now()}`)
    : join(dataRoot, 'service.sock')
  let serviceStarts = 0
  const activeServices = new Set()
  const createService = () => {
    serviceStarts += 1
    const service = createExcalidrawServer({dataRoot})
    activeServices.add(service)
    const close = service.close
    let closed = false
    service.close = async () => {
      if (closed) return
      closed = true
      activeServices.delete(service)
      await close()
    }
    return service
  }
  const first = createSharedFrontend({socketPath, port: 0, createService})
  const second = createSharedFrontend({socketPath, port: 0, createService})
  const clients = []

  t.after(async () => {
    clients.forEach((client) => client.disconnect())
    await Promise.all([first.close(), second.close()])
    await rm(dataRoot, {recursive: true, force: true})
  })

  const [firstAddress, secondAddress] = await Promise.all([first.listen(), second.listen()])
  assert.notEqual(firstAddress.port, secondAddress.port)
  const firstOrigin = `http://127.0.0.1:${firstAddress.port}`
  const secondOrigin = `http://127.0.0.1:${secondAddress.port}`
  const healthResponses = await Promise.all([
    fetch(`${firstOrigin}/health`),
    fetch(`${secondOrigin}/health`),
  ])
  assert.deepEqual(healthResponses.map((response) => response.status), [200, 200])
  assert.equal(activeServices.size, 1)
  const scene = {sceneVersion: 8, iv: 'AAAAAAAAAAAAAAAA', ciphertext: 'AAAAAAAAAAAAAAAAAAAAAA'}

  const saved = await fetch(`${firstOrigin}/api/rooms/shared-room/scene`, {
    method: 'PUT',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({expectedRevision: 0, scene}),
  })
  assert.equal(saved.status, 201)
  const loaded = await fetch(`${secondOrigin}/api/rooms/shared-room/scene`)
  assert.equal(loaded.status, 200)
  assert.deepEqual(await loaded.json(), {formatVersion: 1, revision: 1, ...scene})
  assert.ok(serviceStarts >= 1)

  const firstSocket = await connect(firstOrigin)
  clients.push(firstSocket)
  const firstRoom = nextEvent(firstSocket, 'first-in-room')
  firstSocket.emit('join-room', 'shared-room')
  await firstRoom

  const secondSocket = await connect(secondOrigin)
  clients.push(secondSocket)
  const addedUser = nextEvent(firstSocket, 'new-user')
  const secondRoom = nextEvent(secondSocket, 'room-user-change')
  secondSocket.emit('join-room', 'shared-room')
  assert.deepEqual(await addedUser, [secondSocket.id])
  await secondRoom

  const relayed = nextEvent(firstSocket, 'client-broadcast')
  secondSocket.emit('server-broadcast', 'shared-room', Uint8Array.from([1, 2, 3]), Uint8Array.from({length: 12}).fill(7))
  const [payload] = await relayed
  assert.deepEqual(new Uint8Array(payload), Uint8Array.from([1, 2, 3]))

  await first.close()
  assert.ok(activeServices.size <= 1)
  const afterOwnerExit = await fetch(`${secondOrigin}/api/rooms/shared-room/scene`)
  assert.equal(afterOwnerExit.status, 200)
  assert.deepEqual(await afterOwnerExit.json(), {formatVersion: 1, revision: 1, ...scene})
  assert.equal(activeServices.size, 1)

  const replacementClient = await connect(secondOrigin)
  clients.push(replacementClient)
  const joinedAgain = nextEvent(replacementClient, 'first-in-room')
  replacementClient.emit('join-room', 'another-room')
  await joinedAgain
})
