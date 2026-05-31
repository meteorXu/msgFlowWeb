import { PrismaClient } from "@prisma/client";
import { PrismaLibSql } from "@prisma/adapter-libsql";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

function createPrismaClient() {
  const databaseUrl = process.env.DATABASE_URL;

  if (databaseUrl?.startsWith("libsql://") || databaseUrl?.startsWith("turso://")) {
    // Use Turso with adapter
    const adapter = new PrismaLibSql({ url: databaseUrl });
    // Cast to any to bypass type checking mismatch between adapter and PrismaClient
    return new PrismaClient({ adapter } as any);
  }

  // Use default SQLite for local development
  return new PrismaClient();
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;