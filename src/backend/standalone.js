import { isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createExcalidrawServer } from './server.js'
import { normalizeCollaborationServerUrl } from '../dopame/collaboration-server.js'

export async function startCollaborationServer({
  dataRoot,
  host = '127.0.0.1',
  port = 9001,
  origins = ['http://acde.local'],
}) {
  if (typeof dataRoot !== 'string' || !isAbsolute(dataRoot)) {
    throw new TypeError('EXCALIDRAW_DATA_DIR must be an absolute directory path')
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new RangeError('EXCALIDRAW_PORT must be an integer between 0 and 65535')
  }
  const allowedOrigins = origins.map(normalizeCollaborationServerUrl)
  const service = createExcalidrawServer({ dataRoot, allowedOrigins })
  await new Promise((resolve, reject) => {
    const onError = (error) => {
      service.server.off('listening', onListening)
      reject(error)
    }
    const onListening = () => {
      service.server.off('error', onError)
      resolve()
    }
    service.server.once('error', onError)
    service.server.once('listening', onListening)
    service.server.listen(port, host)
  })
  return service
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const service = await startCollaborationServer({
      dataRoot: process.env.EXCALIDRAW_DATA_DIR,
      host: process.env.EXCALIDRAW_HOST,
      port: process.env.EXCALIDRAW_PORT ? Number(process.env.EXCALIDRAW_PORT) : undefined,
      origins: process.env.EXCALIDRAW_ORIGINS?.split(',').map((origin) => origin.trim()),
    })
    const { address, port } = service.server.address()
    console.log('Excalidraw collaboration service listening on', address, 'port', port)
    for (const signal of ['SIGINT', 'SIGTERM']) {
      process.once(signal, () => service.close().catch((error) => {
        console.error(error)
        process.exitCode = 1
      }))
    }
  } catch (error) {
    console.error(error)
    process.exitCode = 1
  }
}
