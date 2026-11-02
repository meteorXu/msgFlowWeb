CREATE TABLE "RegistrationCode" (
    "email" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RegistrationCode_pkey" PRIMARY KEY ("email")
);

CREATE INDEX "RegistrationCode_expiresAt_idx" ON "RegistrationCode"("expiresAt");

DELETE FROM "SystemSettings" WHERE "key" LIKE 'register_code:%';
