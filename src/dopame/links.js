import { normalizeCollaborationServerUrl } from './collaboration-server.js'

const LINK_KEY_PATTERN = /^[A-Za-z0-9_-]{22}$/
const LINK_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/

export function formatDopameLink({
  kind,
  id,
  key,
  serverUrl,
  appOrigin = globalThis.window?.location?.origin,
}) {
  if (!['room', 'share'].includes(kind) || !LINK_ID_PATTERN.test(id) || !LINK_KEY_PATTERN.test(key)) {
    throw new TypeError('Invalid Excalidraw room or share link data')
  }

  const base = 'excalidraw://' + kind + '/' + id
  const serverOrigin = normalizeCollaborationServerUrl(serverUrl)
  const localOrigin = appOrigin ? normalizeCollaborationServerUrl(appOrigin) : null
  const query = serverOrigin === localOrigin
    ? ''
    : '?server=' + encodeURIComponent(serverOrigin)
  return base + query + '#' + key
}

export function parseDopameLink(value) {
  const match = typeof value === 'string'
    ? value.match(/^excalidraw:\/\/(room|share)\/([A-Za-z0-9_-]{1,128})(?:\?server=([^&#]+))?#([A-Za-z0-9_-]{22})$/)
    : null
  if (!match || !LINK_ID_PATTERN.test(match[2]) || !LINK_KEY_PATTERN.test(match[4])) return null

  const [, kind, id, encodedServerUrl, key] = match
  let serverUrl
  if (encodedServerUrl) {
    try {
      serverUrl = normalizeCollaborationServerUrl(decodeURIComponent(encodedServerUrl))
    } catch {
      return null
    }
  }
  if (kind === 'room') {
    return { kind: 'room', id, key, ...(serverUrl ? { serverUrl } : {}), hash: '#room=' + id + ',' + key }
  }
  return { kind: 'share', id, key, ...(serverUrl ? { serverUrl } : {}), hash: '#json=' + id + ',' + key }
}
