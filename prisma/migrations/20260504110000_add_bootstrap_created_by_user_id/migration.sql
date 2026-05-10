ALTER TABLE "bootstrap_jobs"
ADD COLUMN IF NOT EXISTS "createdByUserId" TEXT;

CREATE INDEX IF NOT EXISTS "bootstrap_jobs_createdByUserId_idx"
ON "bootstrap_jobs"("createdByUserId");
