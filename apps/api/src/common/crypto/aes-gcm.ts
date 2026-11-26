import * as crypto from 'crypto';

export interface EncryptedEnvelope {
  v: 1;
  iv: string;
  tag: string;
  ciphertext: string;
  updatedAt: string;
}

function deriveEncryptionKey(): Buffer {
  const secret =
    process.env.MFA_ENCRYPTION_KEY ||
    process.env.JWT_SECRET ||
    (process.env.NODE_ENV === 'production'
      ? ''
      : 'dev-only-mfa-encryption-key-infa-local');

  if (!secret) {
    throw new Error('MFA_ENCRYPTION_KEY or JWT_SECRET must be configured in production');
  }

  return crypto.createHash('sha256').update(secret).digest();
}

export function encryptAesGcm(plaintext: string): EncryptedEnvelope {
  const key = deriveEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    v: 1,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    updatedAt: new Date().toISOString(),
  };
}

export function decryptAesGcm(envelope: unknown): string | null {
  let parsed: unknown = envelope;
  if (typeof envelope === 'string') {
    try {
      parsed = JSON.parse(envelope);
    } catch {
      return null;
    }
  }

  if (!parsed || typeof parsed !== 'object') return null;
  const data = parsed as Partial<EncryptedEnvelope>;
  if (
    data.v !== 1 ||
    typeof data.iv !== 'string' ||
    typeof data.tag !== 'string' ||
    typeof data.ciphertext !== 'string'
  ) {
    return null;
  }

  try {
    const key = deriveEncryptionKey();
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(data.iv, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(data.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(data.ciphertext, 'base64')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}