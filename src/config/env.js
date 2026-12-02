import fs from 'node:fs';
import path from 'node:path';

export function loadConfig() {
  const envFile = path.resolve(process.cwd(), '.env');
  if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envFile);
  }

  const nodeEnv = process.env.NODE_ENV || 'development';
  const jwtSecret = process.env.JWT_SECRET || (nodeEnv === 'production' ? '' : 'dev-vms-secret-key-change-me');

  if (!jwtSecret) {
    throw new Error('JWT_SECRET environment variable is required in production.');
  }

  return {
    port: Number(process.env.PORT) || 3000,
    nodeEnv,
    jwtSecret,
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || '1d',
    dbPath: process.env.DB_PATH || path.resolve(process.cwd(), 'data', 'vms.sqlite'),
  };
}
