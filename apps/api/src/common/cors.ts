const PRIVATE_LAN_ORIGIN_RE =
  /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})(:\d+)?$/i;

export function isAllowedOrigin(origin?: string): boolean {
  if (!origin) {
    return true;
  }

  const configured = [
    process.env.NEXT_PUBLIC_WEB_URL,
    ...(process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(',') : []),
  ]
    .map((v) => v?.trim())
    .filter((v): v is string => Boolean(v));

  if (configured.includes(origin)) {
    return true;
  }

  const allowLan =
    process.env.ALLOW_LAN_CORS === 'true' ||
    process.env.NODE_ENV !== 'production';

  if (allowLan && PRIVATE_LAN_ORIGIN_RE.test(origin)) {
    return true;
  }

  return false;
}

export const corsOriginDelegate = (
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void,
) => {
  if (isAllowedOrigin(origin)) {
    callback(null, true);
  } else {
    callback(new Error(`Origin not allowed by CORS: ${origin ?? 'unknown'}`), false);
  }
};