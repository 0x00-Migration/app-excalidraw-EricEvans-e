export const IV_LENGTH_BYTES: 12;

export function generateEncryptionKey(returnAs?: "string"): Promise<string>;

export function encryptData(
  key: string,
  data: Uint8Array | ArrayBuffer | Blob | string,
): Promise<{ encryptedBuffer: ArrayBuffer; iv: Uint8Array }>;

export function decryptData(
  iv: Uint8Array,
  encrypted: Uint8Array | ArrayBuffer,
  privateKey: string,
): Promise<ArrayBuffer>;
