CREATE TABLE "AiGuest" (
    "digest" TEXT PRIMARY KEY,
    "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "AiGuest_expiresAt_idx" ON "AiGuest"("expiresAt");

CREATE TABLE "AiRateLimit" (
    "key" TEXT PRIMARY KEY,
    "count" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "AiRateLimit_expiresAt_idx" ON "AiRateLimit"("expiresAt");
