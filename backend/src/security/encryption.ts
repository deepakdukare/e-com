import crypto from 'node:crypto';
import { env } from '../config/env';

const ALGORITHM = 'aes-256-gcm';

function deriveKey(secret: string): Buffer {
  return crypto.createHash('sha256').update(secret).digest();
}

/**
 * AES-256-GCM field-level encryption for PII & payment metadata at rest (Section 9.1).
 * Output format: enc:v1:<iv_b64>:<tag_b64>:<ciphertext_b64>
 */
export function encryptSensitiveField(plaintext: string): string {
  if (!plaintext || plaintext.startsWith('enc:v1:')) return plaintext;
  const key = deriveKey(env.encryptionKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSensitiveField(value: string): string {
  if (!value || !value.startsWith('enc:v1:')) return value;
  const parts = value.split(':');
  if (parts.length !== 5) return value;

  const [, , ivB64, tagB64, dataB64] = parts;
  const key = deriveKey(env.encryptionKey);
  const decipher = crypto.createDecipheriv(
    ALGORITHM,
    key,
    Buffer.from(ivB64, 'base64')
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}
