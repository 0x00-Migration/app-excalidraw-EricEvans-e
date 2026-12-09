import express from 'express'

const MAX_REQUEST_BYTES = 64 * 1024 * 1024

function asyncRoute(handler) {
  return (request, response, next) => {
    Promise.resolve(handler(request, response)).catch(next)
  }
}

function notFound(response, resource) {
  response.status(404).json({ error: { code: 'not_found', message: `${resource} not found` } })
}

export function createApiRouter(storage) {
  const router = express.Router()

  router.get('/rooms/:roomId/scene', asyncRoute(async (request, response) => {
    const scene = await storage.getScene(request.params.roomId)
    if (!scene) return notFound(response, 'Room scene')
    response.json(scene)
  }))

  router.get('/rooms/:roomId/history', asyncRoute(async (request, response) => {
    const revisions = await storage.getSceneHistory(request.params.roomId)
    response.set('Cache-Control', 'no-store').json({ revisions })
  }))

  router.get('/rooms/:roomId/history/:revision', asyncRoute(async (request, response) => {
    const revision = Number(request.params.revision)
    if (!Number.isSafeInteger(revision) || revision < 1) {
      return response.status(400).json({
        error: { code: 'invalid_revision', message: 'Room history revision must be a positive integer' },
      })
    }
    const scene = await storage.getSceneRevision(request.params.roomId, revision)
    if (!scene) return notFound(response, 'Room history revision')
    response.set('Cache-Control', 'no-store').json(scene)
  }))

  router.put(
    '/rooms/:roomId/scene',
    express.json({ limit: MAX_REQUEST_BYTES }),
    asyncRoute(async (request, response) => {
      const { expectedRevision, scene } = request.body ?? {}
      const result = await storage.saveScene(request.params.roomId, scene, expectedRevision)
      if (result.status === 'conflict') return response.status(409).json(result)
      response.status(201).json(result)
    }),
  )

  router.get('/rooms/:roomId/files/:fileId', asyncRoute(async (request, response) => {
    const contents = await storage.getRoomFile(request.params.roomId, request.params.fileId)
    if (!contents) return notFound(response, 'Room file')
    response.type('application/octet-stream').send(contents)
  }))

  router.put(
    '/rooms/:roomId/files/:fileId',
    express.raw({ type: 'application/octet-stream', limit: MAX_REQUEST_BYTES }),
    asyncRoute(async (request, response) => {
      if (!Buffer.isBuffer(request.body)) {
        return response.status(415).json({
          error: { code: 'unsupported_media_type', message: 'Expected application/octet-stream' },
        })
      }
      await storage.putRoomFile(request.params.roomId, request.params.fileId, request.body)
      response.status(204).end()
    }),
  )

  router.post(
    '/shares',
    express.json({ limit: MAX_REQUEST_BYTES }),
    asyncRoute(async (request, response) => {
      const { payload, fileIds } = request.body ?? {}
      if (typeof payload !== 'string' || !/^[A-Za-z0-9_-]+$/.test(payload)) {
        return response.status(400).json({
          error: { code: 'invalid_payload', message: 'Share payload must be base64url data' },
        })
      }
      const payloadBytes = Buffer.from(payload, 'base64url')
      if (
        payload.length % 4 === 1 ||
        payloadBytes.toString('base64url') !== payload ||
        payloadBytes.byteLength < 16
      ) {
        return response.status(400).json({
          error: { code: 'invalid_payload', message: 'Share payload must be valid AES-GCM data' },
        })
      }
      const result = await storage.createShare(payloadBytes, fileIds)
      response.status(201).json(result)
    }),
  )

  router.put(
    '/shares/:shareId/files/:fileId',
    express.raw({ type: 'application/octet-stream', limit: MAX_REQUEST_BYTES }),
    asyncRoute(async (request, response) => {
      if (!Buffer.isBuffer(request.body)) {
        return response.status(415).json({
          error: { code: 'unsupported_media_type', message: 'Expected application/octet-stream' },
        })
      }
      await storage.putShareFile(request.params.shareId, request.params.fileId, request.body)
      response.status(204).end()
    }),
  )

  router.post('/shares/:shareId/publish', asyncRoute(async (request, response) => {
    await storage.publishShare(request.params.shareId)
    response.json({ status: 'published', shareId: request.params.shareId })
  }))

  router.get('/shares/:shareId', asyncRoute(async (request, response) => {
    const payload = await storage.getShare(request.params.shareId)
    if (!payload) return notFound(response, 'Share')
    response.type('text/plain').send(Buffer.from(payload).toString('base64url'))
  }))

  router.get('/shares/:shareId/files/:fileId', asyncRoute(async (request, response) => {
    const contents = await storage.getShareFile(request.params.shareId, request.params.fileId)
    if (!contents) return notFound(response, 'Share file')
    response.type('application/octet-stream').send(contents)
  }))

  router.use((error, request, response, next) => {
    if (response.headersSent) return next(error)

    if (!error.status && error.code === 'ENOENT') {
      return response.status(404).json({
        error: { code: 'not_found', message: 'Stored resource not found' },
      })
    }
    if ([400, 404, 409].includes(error.status)) {
      return response.status(error.status).json({
        error: { code: error.code ?? 'invalid_request', message: error.message },
      })
    }
    if (error instanceof RangeError) {
      return response.status(413).json({
        error: { code: 'payload_too_large', message: error.message },
      })
    }
    if (error instanceof TypeError) {
      return response.status(400).json({
        error: { code: 'invalid_request', message: error.message },
      })
    }
    if (error.status === 413) {
      return response.status(413).json({
        error: { code: 'payload_too_large', message: 'Request exceeds the storage size limit' },
      })
    }
    console.error('Excalidraw API request failed:', error)
    response.status(500).json({
      error: { code: 'storage_error', message: 'The requested data could not be stored' },
    })
  })

  return router
}
