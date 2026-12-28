/**
 * Shared Prisma client
 *
 * One client (and so one connection pool) for the whole backend. Creating a
 * client per module multiplies database connections, which matters most on
 * serverless where every cold start pays for each pool.
 */

import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as { __wordigoPrisma?: PrismaClient };

export const prisma: PrismaClient = globalForPrisma.__wordigoPrisma ?? new PrismaClient();

// Reuse the client across hot reloads in development and warm serverless invocations.
globalForPrisma.__wordigoPrisma = prisma;

export default prisma;
