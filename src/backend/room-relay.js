import { Server as SocketIO } from 'socket.io'

export function attachRoomRelay(httpServer, { allowedOrigins, allowsOrigin } = {}) {
  const io = new SocketIO(httpServer, {
    path: '/api/socket.io',
    transports: ['websocket', 'polling'],
    serveClient: false,
    ...(allowedOrigins && {
      cors: { origin: allowedOrigins },
      allowRequest: (request, done) => done(null, allowsOrigin(request.headers.origin)),
    }),
  })

  io.on('connection', (socket) => {
    io.to(socket.id).emit('init-room')

    socket.on('join-room', async (roomId) => {
      if (typeof roomId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(roomId)) return
      await socket.join(roomId)
      const clients = await io.in(roomId).fetchSockets()

      if (clients.length <= 1) {
        io.to(socket.id).emit('first-in-room')
      } else {
        socket.broadcast.to(roomId).emit('new-user', socket.id)
      }

      io.in(roomId).emit(
        'room-user-change',
        clients.map((client) => client.id),
      )
    })

    socket.on('server-broadcast', (roomId, encryptedData, iv) => {
      if (typeof roomId !== 'string') return
      socket.broadcast.to(roomId).emit('client-broadcast', encryptedData, iv)
    })

    socket.on('server-volatile-broadcast', (roomId, encryptedData, iv) => {
      if (typeof roomId !== 'string') return
      socket.volatile.broadcast
        .to(roomId)
        .emit('client-broadcast', encryptedData, iv)
    })

    socket.on('user-follow', async (payload) => {
      const target = payload?.userToFollow?.socketId
      const action = payload?.action
      if (typeof target !== 'string' || !['FOLLOW', 'UNFOLLOW'].includes(action)) return

      const roomId = `follow@${target}`
      if (action === 'FOLLOW') {
        await socket.join(roomId)
      } else {
        await socket.leave(roomId)
      }

      const clients = await io.in(roomId).fetchSockets()
      io.to(target).emit(
        'user-follow-room-change',
        clients.map((client) => client.id),
      )
    })

    socket.on('disconnecting', async () => {
      for (const roomId of [...socket.rooms]) {
        const clients = (await io.in(roomId).fetchSockets()).filter(
          (client) => client.id !== socket.id,
        )
        const isFollowRoom = roomId.startsWith('follow@')

        if (!isFollowRoom && clients.length > 0) {
          socket.broadcast.to(roomId).emit(
            'room-user-change',
            clients.map((client) => client.id),
          )
        }

        if (isFollowRoom && clients.length === 0) {
          io.to(roomId.slice('follow@'.length)).emit('broadcast-unfollow')
        }
      }
    })

    socket.on('disconnect', () => {
      socket.removeAllListeners()
      socket.disconnect()
    })
  })

  return io
}
