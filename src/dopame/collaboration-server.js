export function normalizeCollaborationServerUrl(value) {
  if (typeof value !== 'string' || value.trim() !== value || value.length === 0) {
    throw new TypeError('Collaboration server URL must be a nonempty URL')
  }

  const url = new URL(value)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    (url.pathname !== '/' && url.pathname !== '') ||
    url.search ||
    url.hash
  ) {
    throw new TypeError('Collaboration server URL must be an HTTP origin')
  }
  return url.origin
}

export function resolveCollaborationServerUrl({
  linkServerUrl,
  configuredServerUrl,
  appOrigin,
}) {
  return normalizeCollaborationServerUrl(linkServerUrl ?? (configuredServerUrl || appOrigin))
}

export function getCollaborationServerUrl(
  linkServerUrl = new URLSearchParams(globalThis.window?.location?.search || '').get('server'),
) {
  const location = globalThis.window?.location
  const configuredServerUrl = import.meta.env?.VITE_EXCALIDRAW_SERVER_URL
  const appOrigin = location?.origin
  return resolveCollaborationServerUrl({linkServerUrl, configuredServerUrl, appOrigin})
}

export function collaborationApiUrl(path, serverUrl = getCollaborationServerUrl()) {
  if (!path.startsWith('/api/')) {
    throw new TypeError('Collaboration API path must start with /api/')
  }
  return serverUrl + path
}
