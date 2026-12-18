export interface AppConfig {
  nodeEnv: string;
  port: number;
  webUrl: string;
  databaseUrl: string;
  redisUrl: string;
  jwt: {
    secret: string;
    refreshSecret: string;
    expiresIn: string;
    refreshExpiresIn: string;
  };
}

const resolveJwtSecret = (envVar: string | undefined, name: string, nodeEnv: string): string => {
  if (envVar && envVar.trim().length > 0) {
    return envVar;
  }
  if (nodeEnv === 'production') {
    throw new Error(`${name} must be configured in production`);
  }
  return `dev-only-${name.toLowerCase()}-infa-local`;
};

export default (): AppConfig => {
  const nodeEnv = process.env.NODE_ENV || 'development';
  return {
    nodeEnv,
    port: parseInt(process.env.API_PORT || process.env.PORT || '5001', 10),
    webUrl: process.env.NEXT_PUBLIC_WEB_URL || 'http://localhost:3000',
    databaseUrl: process.env.DATABASE_URL || '',
    redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
    jwt: {
      secret: resolveJwtSecret(process.env.JWT_SECRET, 'JWT_SECRET', nodeEnv),
      refreshSecret: resolveJwtSecret(
        process.env.JWT_REFRESH_SECRET,
        'JWT_REFRESH_SECRET',
        nodeEnv,
      ),
      expiresIn: process.env.JWT_EXPIRES_IN || '15m',
      refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
    },
  };
};
