import crypto from 'node:crypto';

const localSecret = crypto.randomBytes(32).toString('hex');

export interface DemoSessionClaims {
  channelName: string;
  participantId: string;
  iat: number;
  exp: number;
}

const DEFAULT_TTL_SECONDS = 3600;

function resolveSessionSecret(overrideSecret?: string): string {
  return (
    overrideSecret ||
    process.env.SCENARIO_SESSION_SECRET ||
    process.env.NEXT_AGORA_APP_CERTIFICATE ||
    localSecret
  );
}

function signPayload(encodedPayload: string, secret: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(encodedPayload)
    .digest('base64url');
}

/** Mint an HMAC-SHA256 signed X-Demo-Session token scoped to channel and participant. */
export function createSessionToken(options: {
  channelName: string;
  participantId: string;
  secret?: string;
  ttlSeconds?: number;
}): string {
  const now = Math.floor(Date.now() / 1000);
  const ttl = options.ttlSeconds ?? DEFAULT_TTL_SECONDS;
  const claims: DemoSessionClaims = {
    channelName: options.channelName,
    participantId: options.participantId,
    iat: now,
    exp: now + ttl,
  };
  const encodedPayload = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const signature = signPayload(encodedPayload, resolveSessionSecret(options.secret));
  return `${encodedPayload}.${signature}`;
}

/** Verify and decode an X-Demo-Session header using constant-time HMAC comparison. */
export function verifySessionToken(
  token: string | null | undefined,
  overrideSecret?: string,
): DemoSessionClaims | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [encodedPayload, providedSignature] = parts;
  if (!encodedPayload || !providedSignature) return null;

  const expectedSignature = signPayload(
    encodedPayload,
    resolveSessionSecret(overrideSecret),
  );
  const providedBuf = Buffer.from(providedSignature, 'utf8');
  const expectedBuf = Buffer.from(expectedSignature, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8'),
    ) as Partial<DemoSessionClaims>;
    if (
      typeof parsed.channelName !== 'string' ||
      !parsed.channelName ||
      typeof parsed.participantId !== 'string' ||
      !parsed.participantId ||
      typeof parsed.exp !== 'number' ||
      typeof parsed.iat !== 'number'
    ) {
      return null;
    }
    const now = Math.floor(Date.now() / 1000);
    if (parsed.exp < now) return null;
    return parsed as DemoSessionClaims;
  } catch {
    return null;
  }
}
