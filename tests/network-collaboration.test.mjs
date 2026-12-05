import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { io } from 'socket.io-client'
import { startCollaborationServer } from '../src/backend/standalone.js'

test('serves remote clients over HTTP and WebSocket from the Dopame origin', { timeout: 10000 }, async (t) => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'excalidraw-network-test-'))
  const service = await startCollaborationServer({ dataRoot, port: 0 })
  const { port } = service.server.address()
  const origin = 'http://acde.local'
  const endpoint = 'http://127.0.0.1:' + port
  const connect = (clientOrigin) => io(endpoint, {
    path: '/api/socket.io',
    transports: ['websocket'],
    extraHeaders: { Origin: clientOrigin },
    reconnection: false,
  })
  const first = connect(origin)
  const second = connect(origin)
  const rejected = connect('https://other.example')
  const rejection = once(rejected, 'connect_error')
  t.after(async () => {
    for (const client of [first, second, rejected]) client.disconnect()
    await service.close()
    await rm(dataRoot, { recursive: true, force: true })
  })

  const room = 'network-test'
  const path = endpoint + '/api/rooms/' + room + '/scene'
  const preflight = await fetch(path, {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': 'PUT',
      'Access-Control-Request-Headers': 'content-type',
    },
  })
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin)
  assert.equal((await fetch(path, { headers: { Origin: 'https://other.example' } })).status, 403)
  assert.equal((await rejection)[0].message, 'websocket error')

  const scene = { sceneVersion: 1, iv: 'AAAAAAAAAAAAAAAA', ciphertext: 'AAAAAAAAAAAAAAAAAAAAAA' }
  const saved = await fetch(path, {
    method: 'PUT',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedRevision: 0, scene }),
  })
  assert.equal(saved.status, 201)
  const loaded = await fetch(path, { headers: { Origin: origin } })
  assert.equal(loaded.headers.get('access-control-allow-origin'), origin)
  assert.deepEqual(await loaded.json(), { formatVersion: 1, revision: 1, ...scene })

  const joinRoom = async (client) => {
    const members = once(client, 'room-user-change')
    client.emit('join-room', room)
    await members
  }
  await joinRoom(first)
  await joinRoom(second)
  const broadcast = once(second, 'client-broadcast')
  first.emit('server-broadcast', room, 'encrypted update', 'iv')
  assert.deepEqual(await broadcast, ['encrypted update', 'iv'])
})
