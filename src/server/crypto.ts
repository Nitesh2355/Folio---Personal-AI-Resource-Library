import crypto from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;

let ephemeralKey: Buffer | null = null;
let warnedEphemeral = false;

function getEncryptionKey(): { key: Buffer; persistent: boolean } {
  const secret = process.env.ENCRYPTION_SECRET?.trim();
  if (secret && secret.length >= 16 && secret !== 'CHANGE_ME_TO_A_32_BYTE_RANDOM_SECRET') {
    const key = crypto.createHash('sha256').update(secret, 'utf8').digest();
    return { key, persistent: true };
  }
  if (!ephemeralKey) {
    ephemeralKey = crypto.randomBytes(32);
    if (process.env.NODE_ENV === 'production' && !warnedEphemeral) {
      warnedEphemeral = true;
      console.warn(
        '[Folio Security] ENCRYPTION_SECRET is not set. Using an ephemeral in-memory key; saved BYOK AI keys will not survive server restarts.'
      );
    }
  }
  return { key: ephemeralKey, persistent: false };
}

export function isEncryptionSecretConfigured(): boolean {
  return getEncryptionKey().persistent;
}

export function encryptApiKey(plaintext: string): string {
  const { key } = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptApiKey(payload: string): string | null {
  try {
    const parts = payload.split(':');
    if (parts.length !== 4 || parts[0] !== 'v1') {
      return null;
    }
    const { key } = getEncryptionKey();
    const iv = Buffer.from(parts[1], 'base64');
    const authTag = Buffer.from(parts[2], 'base64');
    const ciphertext = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function maskApiKey(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (trimmed.length <= 8) {
    return '••••••••';
  }
  const prefix = trimmed.slice(0, 4);
  const suffix = trimmed.slice(-4);
  return `${prefix}••••••••${suffix}`;
}
