import { PrismaClient } from '@prisma/client';
import { env } from './env.js';

declare global {
  var __instaflowPrisma: PrismaClient | undefined;
}

export const prisma =
  globalThis.__instaflowPrisma ??
  new PrismaClient({
    log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (env.NODE_ENV !== 'production') {
  globalThis.__instaflowPrisma = prisma;
}

