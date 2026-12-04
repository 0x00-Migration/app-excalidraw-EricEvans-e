import { gcm } from '@noble/ciphers/aes.js'

export const IV_LENGTH_BYTES = 12
const AES_KEY_LENGTH_BYTES = 16

function createIV() {
  return globalThis.crypto.getRandomValues(new Uint8Array(IV_LENGTH_BYTES))
}

function encodeBase64Url(bytes) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function decodeJwkKey(key) {
  if (typeof key !== 'string') throw new TypeError('AES-GCM key must use the JWK base64url string format')
  const base64 = key.replaceAll('-', '+').replaceAll('_', '/')
  const padded = base64 + '='.repeat((4 - base64.length % 4) % 4)
  const binary = atob(padded)
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
  if (bytes.byteLength !== AES_KEY_LENGTH_BYTES) {
    throw new TypeError(`AES-128-GCM requires a ${AES_KEY_LENGTH_BYTES}-byte JWK key`)
  }
  return bytes
}

async function toBytes(data) {
  if (typeof data === 'string') return new TextEncoder().encode(data)
  if (data instanceof Uint8Array) return data
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  if (data instanceof Blob) return new Uint8Array(await data.arrayBuffer())
  throw new TypeError('AES-GCM data must be a string, Uint8Array, ArrayBuffer, Blob, or File')
}

function copyArrayBuffer(bytes) {
  return bytes.slice().buffer
}

export async function generateEncryptionKey(returnAs = 'string') {
  if (returnAs !== 'string') {
    throw new TypeError('Dopame Excalidraw supports JWK string encryption keys only')
  }
  return encodeBase64Url(globalThis.crypto.getRandomValues(new Uint8Array(AES_KEY_LENGTH_BYTES)))
}

export async function encryptData(key, data) {
  const nonce = createIV()
  const encrypted = gcm(decodeJwkKey(key), nonce).encrypt(await toBytes(data))
  return { encryptedBuffer: copyArrayBuffer(encrypted), iv: nonce }
}

export async function decryptData(iv, encrypted, privateKey) {
  const nonce = new Uint8Array(iv)
  if (nonce.byteLength !== IV_LENGTH_BYTES) {
    throw new TypeError(`AES-GCM requires a ${IV_LENGTH_BYTES}-byte IV`)
  }
  return copyArrayBuffer(gcm(decodeJwkKey(privateKey), nonce).decrypt(await toBytes(encrypted)))
}
