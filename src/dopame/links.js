const LINK_KEY_PATTERN = /^[A-Za-z0-9_-]{22}$/
const LINK_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/

export function parseDopameLink(value) {
  const match = typeof value === 'string'
    ? value.match(/^excalidraw:\/\/(room|share)\/([A-Za-z0-9_-]{1,128})#([A-Za-z0-9_-]{22})$/)
    : null
  if (!match || !LINK_ID_PATTERN.test(match[2]) || !LINK_KEY_PATTERN.test(match[3])) return null

  const [, kind, id, key] = match
  if (kind === 'room') {
    return { kind: 'room', id, key, hash: `#room=${id},${key}` }
  }
  return { kind: 'share', id, key, hash: `#json=${id},${key}` }
}
