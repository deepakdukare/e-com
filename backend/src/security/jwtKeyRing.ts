import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { AuthPayload } from '../types/domain';

export interface SigningKey {
  kid: string;
  secret: string;
  createdAt: string;
}

/**
 * Rotating HMAC-SHA256 key ring supporting active signing key + prior verification keys (Section 5.2.1).
 */
class JwtKeyRing {
  private keys: SigningKey[] = [];

  constructor() {
    const rawKeys = env.jwtSigningKeys;
    if (rawKeys && rawKeys.length > 0) {
      this.keys = rawKeys.map((secret, idx) => ({
        kid: `key_v${rawKeys.length - idx}`,
        secret,
        createdAt: new Date().toISOString(),
      }));
    } else {
      this.keys = [
        {
          kid: 'key_v1',
          secret: env.jwtAccessSecret,
          createdAt: new Date().toISOString(),
        },
      ];
    }
  }

  public getActiveKey(): SigningKey {
    return this.keys[0];
  }

  public listKeyIds(): string[] {
    return this.keys.map((k) => k.kid);
  }

  public rotateKey(newSecret: string): SigningKey {
    const next: SigningKey = {
      kid: `key_v${this.keys.length + 1}`,
      secret: newSecret,
      createdAt: new Date().toISOString(),
    };
    this.keys.unshift(next);
    if (this.keys.length > 5) {
      this.keys.pop();
    }
    return next;
  }

  public sign(payload: AuthPayload): string {
    const active = this.getActiveKey();
    return jwt.sign(payload, active.secret, {
      algorithm: 'HS256',
      expiresIn: env.jwtAccessExpiresIn as jwt.SignOptions['expiresIn'],
      keyid: active.kid,
    });
  }

  public verify(token: string): AuthPayload {
    const decodedComplete = jwt.decode(token, { complete: true }) as {
      header?: { kid?: string };
    } | null;
    const kid = decodedComplete?.header?.kid;

    if (kid) {
      const match = this.keys.find((k) => k.kid === kid);
      if (match) {
        return jwt.verify(token, match.secret, { algorithms: ['HS256'] }) as AuthPayload;
      }
    }

    // Fallback across active/previous keys in ring
    let lastError: unknown;
    for (const key of this.keys) {
      try {
        return jwt.verify(token, key.secret, { algorithms: ['HS256'] }) as AuthPayload;
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError || new Error('Invalid token');
  }
}

export const jwtKeyRing = new JwtKeyRing();
