import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'

const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/
const DEFAULT_MAX_BYTES = 64 * 1024 * 1024
const DEFAULT_MAX_HISTORY_ENTRIES = 20
const DEFAULT_MAX_HISTORY_BYTES = 16 * 1024 * 1024
const EMPTY_HISTORY_BYTES = Buffer.byteLength('{"formatVersion":1,"revisions":[]}\n')
const QUEUES_BY_ROOT = new Map()

function checkedSizeLimit(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`${name} must be a nonnegative safe integer`)
  }
  return value
}

function validateId(value, label) {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    throw new TypeError(`Invalid ${label} id`)
  }
  return value
}

function encodeBytes(value) {
  return Buffer.from(value).toString('base64url')
}

function decodeBytes(value, label) {
  if (
    typeof value !== 'string' ||
    !/^[A-Za-z0-9_-]*$/.test(value) ||
    value.length % 4 === 1
  ) {
    throw new TypeError(`Invalid ${label} encoding`)
  }
  const bytes = Buffer.from(value, 'base64url')
  if (bytes.toString('base64url') !== value) {
    throw new TypeError(`Invalid ${label} encoding`)
  }
  return bytes
}

function isMissing(error) {
  return error && error.code === 'ENOENT'
}

function storageError(status, code, message) {
  const error = new Error(message)
  error.status = status
  error.code = code
  return error
}

function currentSceneRecord(scene) {
  if (!scene) return null
  const { savedAt: _savedAt, history: _history, ...current } = scene
  return current
}

function createAtomicFileWriter(ensureSafeDirectory) {
  let sequence = 0

  return async (filePath, contents) => {
    await ensureSafeDirectory(dirname(filePath))
    const existing = await lstat(filePath).catch((error) => {
      if (isMissing(error)) return null
      throw error
    })
    if (existing && (!existing.isFile() || existing.isSymbolicLink())) {
      throw new Error('Stored files must be regular files')
    }
    const temporaryPath = `${filePath}.${process.pid}.${sequence++}.${randomUUID()}.tmp`
    try {
      await writeFile(temporaryPath, contents, { flag: 'wx' })
      await rename(temporaryPath, filePath)
    } catch (error) {
      await rm(temporaryPath, { force: true }).catch(() => {})
      throw error
    }
  }
}

export function createFileStorage(dataRoot, options = {}) {
  if (typeof dataRoot !== 'string' || dataRoot.length === 0) {
    throw new TypeError('An application data directory is required')
  }

  const root = resolve(dataRoot)
  const roomsRoot = join(root, 'rooms')
  const sharesRoot = join(root, 'shares')
  const maxSceneBytes = checkedSizeLimit(options.maxSceneBytes ?? DEFAULT_MAX_BYTES, 'maxSceneBytes')
  const maxFileBytes = checkedSizeLimit(options.maxFileBytes ?? DEFAULT_MAX_BYTES, 'maxFileBytes')
  const maxShareBytes = checkedSizeLimit(options.maxShareBytes ?? DEFAULT_MAX_BYTES, 'maxShareBytes')
  const maxHistoryEntries = checkedSizeLimit(
    options.maxHistoryEntries ?? DEFAULT_MAX_HISTORY_ENTRIES,
    'maxHistoryEntries',
  )
  const maxHistoryBytes = checkedSizeLimit(
    options.maxHistoryBytes ?? DEFAULT_MAX_HISTORY_BYTES,
    'maxHistoryBytes',
  )
  const rootKey = resolve(dataRoot)
  let queues = QUEUES_BY_ROOT.get(rootKey)
  if (!queues) {
    queues = { rooms: new Map(), shares: new Map() }
    QUEUES_BY_ROOT.set(rootKey, queues)
  }
  const writeFileAtomically = createAtomicFileWriter(ensureSafeDirectory)

  async function checkSafeDirectory(directory, create = false) {
    const rootStat = await lstat(root).catch(async (error) => {
      if (!isMissing(error) || !create) {
        if (isMissing(error)) return null
        throw error
      }
      await mkdir(root, { recursive: true })
      return lstat(root)
    })
    if (!rootStat) return false
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
      throw new Error('Application data root must be a real directory')
    }

    const pathFromRoot = relative(root, directory)
    if (pathFromRoot === '..' || pathFromRoot.startsWith(`..${sep}`)) {
      throw new Error('Storage path escaped the application data directory')
    }

    let current = root
    for (const part of pathFromRoot.split(sep).filter(Boolean)) {
      current = join(current, part)
      if (create) {
        try {
          await mkdir(current)
        } catch (error) {
          if (error.code !== 'EEXIST') throw error
        }
      }
      let entry
      try {
        entry = await lstat(current)
      } catch (error) {
        if (isMissing(error)) return false
        throw error
      }
      if (!entry.isDirectory() || entry.isSymbolicLink()) {
        throw new Error('Storage directories cannot be symlinks')
      }
    }
    return true
  }

  async function ensureSafeDirectory(directory) {
    await checkSafeDirectory(directory, true)
  }

  async function readRegularFile(filePath) {
    if (!(await checkSafeDirectory(dirname(filePath)))) return null
    try {
      const entry = await lstat(filePath)
      if (!entry.isFile() || entry.isSymbolicLink()) {
        throw new Error('Stored files must be regular files')
      }
      return await readFile(filePath)
    } catch (error) {
      if (isMissing(error)) return null
      throw error
    }
  }

  function withQueue(queues, key, operation) {
    const previous = queues.get(key) ?? Promise.resolve()
    const current = previous.catch(() => {}).then(operation)
    queues.set(key, current)
    return current.finally(() => {
      if (queues.get(key) === current) queues.delete(key)
    })
  }

  async function readJson(filePath) {
    try {
      const contents = await readRegularFile(filePath)
      return contents === null ? null : JSON.parse(contents.toString('utf8'))
    } catch (error) {
      throw error
    }
  }

  function roomDirectory(roomId) {
    return join(roomsRoot, validateId(roomId, 'room'))
  }

  function roomScenePath(roomId) {
    return join(roomDirectory(roomId), 'scene.json')
  }

  function roomFilePath(roomId, fileId) {
    return join(roomDirectory(roomId), 'files', `${validateId(fileId, 'file')}.bin`)
  }

  function shareDirectory(shareId) {
    return join(sharesRoot, validateId(shareId, 'share'))
  }

  function shareFilePath(directory, fileId) {
    return join(directory, 'files', `${validateId(fileId, 'file')}.bin`)
  }

  async function readShareManifest(directory) {
    return readJson(join(directory, 'manifest.json'))
  }

  function roomHistoryPath(roomId) {
    return join(roomDirectory(roomId), 'history.json')
  }

  async function readHistory(roomId, current) {
    const history = await readJson(roomHistoryPath(roomId))
    if (history && (history.formatVersion !== 1 || !Array.isArray(history.revisions))) {
      throw new Error('Unsupported room history format')
    }
    return history?.revisions ?? (Array.isArray(current?.history) ? current.history : [])
  }

  return {
    async getScene(roomId) {
      const scene = await readJson(roomScenePath(roomId))
      if (scene && scene.formatVersion !== 1) {
        throw new Error('Unsupported room scene format version')
      }
      return currentSceneRecord(scene)
    },

    async getSceneHistory(roomId) {
      const scene = await readJson(roomScenePath(roomId))
      if (!scene) return []
      if (scene.formatVersion !== 1) {
        throw new Error('Unsupported room scene format version')
      }
      const revisions = await readHistory(roomId, scene)
      return revisions
        .filter(({ revision }) => revision < scene.revision)
        .map(({ revision, sceneVersion, savedAt }) => ({ revision, sceneVersion, savedAt }))
        .sort((first, second) => second.revision - first.revision)
    },

    async getSceneRevision(roomId, revision) {
      if (!Number.isSafeInteger(revision) || revision < 1) {
        throw new TypeError('Room history revision must be a positive integer')
      }
      const scene = await readJson(roomScenePath(roomId))
      if (!scene || scene.formatVersion !== 1 || revision >= scene.revision) return null
      const revisions = await readHistory(roomId, scene)
      const previous = revisions.find((entry) => entry.revision === revision)
      if (!previous) return null
      return { formatVersion: 1, ...previous }
    },

    async saveScene(roomId, scene, expectedRevision) {
      validateId(roomId, 'room')
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
        throw new TypeError('Expected room revision must be a nonnegative integer')
      }
      if (!scene || typeof scene !== 'object' || Array.isArray(scene)) {
        throw new TypeError('Room scene must be an object')
      }
      if (!Number.isSafeInteger(scene.sceneVersion) || scene.sceneVersion < 0) {
        throw new TypeError('Room scene version must be a nonnegative integer')
      }

      const encodedScene = {
        sceneVersion: scene.sceneVersion,
        iv: scene.iv,
        ciphertext: scene.ciphertext,
      }
      if (decodeBytes(encodedScene.iv, 'scene IV').byteLength !== 12) {
        throw new TypeError('AES-GCM scene IV must be 12 bytes')
      }
      const ciphertext = decodeBytes(encodedScene.ciphertext, 'scene ciphertext')
      if (ciphertext.byteLength < 16) {
        throw new TypeError('AES-GCM scene ciphertext must include its authentication tag')
      }
      if (Buffer.byteLength(JSON.stringify(encodedScene)) > maxSceneBytes) {
        throw new RangeError('Room scene exceeds the storage size limit')
      }

      return withQueue(queues.rooms, roomId, async () => {
        const filePath = roomScenePath(roomId)
        const current = await readJson(filePath)
        const revision = current?.revision ?? 0
        if (revision !== expectedRevision) {
          return { status: 'conflict', revision, scene: currentSceneRecord(current) }
        }

        const savedAt = Date.now()
        const history = (await readHistory(roomId, current)).filter((entry) =>
          entry.revision < revision,
        )
        const sameSnapshot = current?.sceneVersion === encodedScene.sceneVersion &&
          current.iv === encodedScene.iv && current.ciphertext === encodedScene.ciphertext
        if (current && !sameSnapshot && maxHistoryEntries && maxHistoryBytes) {
          const previous = {
            revision: current.revision,
            sceneVersion: current.sceneVersion,
            iv: current.iv,
            ciphertext: current.ciphertext,
            savedAt: current.savedAt ?? savedAt,
          }
          if (Buffer.byteLength(JSON.stringify(previous)) + EMPTY_HISTORY_BYTES <= maxHistoryBytes) {
            history.push(previous)
          }
        }
        let historyBytes = EMPTY_HISTORY_BYTES
        let firstRetained = history.length
        while (firstRetained > 0 && history.length - firstRetained < maxHistoryEntries) {
          const bytes = Buffer.byteLength(JSON.stringify(history[firstRetained - 1])) +
            (firstRetained === history.length ? 0 : 1)
          if (historyBytes + bytes > maxHistoryBytes) break
          historyBytes += bytes
          firstRetained -= 1
        }

        // Publish the archive first. Readers only expose revisions superseded by scene.json.
        if (history.length || Array.isArray(current?.history)) {
          await writeFileAtomically(roomHistoryPath(roomId), `${JSON.stringify({
            formatVersion: 1,
            revisions: history.slice(firstRetained),
          })}\n`)
        }
        const next = {
          formatVersion: 1,
          revision: revision + 1,
          ...encodedScene,
          ciphertext: encodeBytes(ciphertext),
          savedAt,
        }
        await writeFileAtomically(filePath, `${JSON.stringify(next)}\n`)
        return { status: 'saved', revision: next.revision }
      })
    },

    async getRoomFile(roomId, fileId) {
      return readRegularFile(roomFilePath(roomId, fileId))
    },

    async putRoomFile(roomId, fileId, contents) {
      const bytes = Buffer.from(contents)
      if (bytes.byteLength > maxFileBytes) {
        throw new RangeError('Room file exceeds the storage size limit')
      }
      await writeFileAtomically(roomFilePath(roomId, fileId), bytes)
    },

    async createShare(payload, fileIds) {
      const bytes = Buffer.from(payload)
      if (bytes.byteLength < 16) {
        throw new TypeError('Encrypted share payload must include its authentication tag')
      }
      if (bytes.byteLength > maxShareBytes) {
        throw new RangeError('Share payload exceeds the storage size limit')
      }
      if (!Array.isArray(fileIds) || fileIds.length > 1000) {
        throw new TypeError('Share file ids must be an array with at most 1000 entries')
      }
      const expectedFiles = [...new Set(fileIds.map((fileId) => validateId(fileId, 'file')))].sort()

      await ensureSafeDirectory(sharesRoot)
      let shareId
      let directory
      for (;;) {
        shareId = randomUUID().replaceAll('-', '')
        directory = shareDirectory(shareId)
        try {
          await mkdir(directory)
          break
        } catch (error) {
          if (error.code !== 'EEXIST') throw error
        }
      }
      try {
        const manifest = {
          formatVersion: 1,
          status: 'staging',
          payload: encodeBytes(bytes),
          expectedFiles,
        }
        await writeFileAtomically(join(directory, 'manifest.json'), `${JSON.stringify(manifest)}\n`)
      } catch (error) {
        await rm(directory, { recursive: true, force: true })
        throw error
      }
      return { shareId }
    },

    async putShareFile(shareId, fileId, contents) {
      const bytes = Buffer.from(contents)
      if (bytes.byteLength > maxFileBytes) {
        throw new RangeError('Share file exceeds the storage size limit')
      }

      return withQueue(queues.shares, shareId, async () => {
        const directory = shareDirectory(shareId)
        const manifest = await readShareManifest(directory)
        if (!manifest || manifest.formatVersion !== 1 || manifest.status !== 'staging') {
          if (!manifest) throw storageError(404, 'share_not_found', 'Share not found')
          throw storageError(409, 'share_not_accepting_files', 'Share is not accepting files')
        }
        if (!manifest.expectedFiles.includes(validateId(fileId, 'file'))) {
          throw storageError(400, 'share_file_not_declared', 'File was not declared for this share')
        }
        await writeFileAtomically(shareFilePath(directory, fileId), bytes)
      })
    },

    async publishShare(shareId) {
      return withQueue(queues.shares, shareId, async () => {
        const directory = shareDirectory(shareId)
        const manifest = await readShareManifest(directory)
        if (manifest?.formatVersion === 1 && manifest.status === 'published') return
        if (!manifest) throw storageError(404, 'share_not_found', 'Share not found')
        if (manifest.formatVersion !== 1) {
          throw new Error('Unsupported share format version')
        }
        if (manifest.status !== 'staging') {
          throw storageError(409, 'share_not_staging', 'Share is not awaiting publication')
        }

        for (const fileId of manifest.expectedFiles) {
          const filesDirectory = dirname(shareFilePath(directory, fileId))
          if (!(await checkSafeDirectory(filesDirectory))) {
            throw storageError(409, 'share_incomplete', `Missing share file ${fileId}`)
          }
          try {
            const fileStat = await lstat(shareFilePath(directory, fileId))
            if (!fileStat.isFile() || fileStat.isSymbolicLink()) {
              throw storageError(409, 'share_incomplete', `Missing share file ${fileId}`)
            }
          } catch (error) {
            if (isMissing(error)) {
              throw storageError(409, 'share_incomplete', `Missing share file ${fileId}`)
            }
            throw error
          }
        }

        await writeFileAtomically(
          join(directory, 'manifest.json'),
          `${JSON.stringify({ ...manifest, status: 'published' })}\n`,
        )
      })
    },

    async getShare(shareId) {
      const directory = shareDirectory(shareId)
      const manifest = await readShareManifest(directory)
      if (!manifest || manifest.formatVersion !== 1 || manifest.status !== 'published') return null
      return decodeBytes(manifest.payload, 'share payload')
    },

    async getShareFile(shareId, fileId) {
      const manifest = await readShareManifest(shareDirectory(shareId))
      if (!manifest || manifest.formatVersion !== 1 || manifest.status !== 'published') return null
      return readRegularFile(shareFilePath(shareDirectory(shareId), fileId))
    },
  }
}
