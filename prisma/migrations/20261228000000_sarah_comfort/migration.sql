CREATE TABLE "SarahComfortRound" (
    "key" TEXT PRIMARY KEY,
    "round" INTEGER NOT NULL CHECK ("round" IN (1, 2)),
    "userId" TEXT REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "guestDigest" TEXT REFERENCES "AiGuest"("digest") ON DELETE CASCADE ON UPDATE CASCADE,
    CHECK (num_nonnulls("userId", "guestDigest") = 1)
);
CREATE INDEX "SarahComfortRound_userId_idx" ON "SarahComfortRound"("userId");
CREATE INDEX "SarahComfortRound_guestDigest_idx" ON "SarahComfortRound"("guestDigest");
