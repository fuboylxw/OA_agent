CREATE TABLE IF NOT EXISTS "bootstrap_artifacts" (
    "id" TEXT NOT NULL,
    "bootstrapJobId" TEXT NOT NULL,
    "roundNo" INTEGER NOT NULL DEFAULT 0,
    "artifactType" TEXT NOT NULL,
    "artifactKey" TEXT NOT NULL,
    "producerAgent" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "confidence" DOUBLE PRECISION,
    "content" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bootstrap_artifacts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "bootstrap_artifacts_bootstrapJobId_roundNo_artifactType_idx"
ON "bootstrap_artifacts"("bootstrapJobId", "roundNo", "artifactType");

CREATE INDEX IF NOT EXISTS "bootstrap_artifacts_bootstrapJobId_artifactKey_idx"
ON "bootstrap_artifacts"("bootstrapJobId", "artifactKey");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'bootstrap_artifacts_bootstrapJobId_fkey'
    ) THEN
        ALTER TABLE "bootstrap_artifacts"
        ADD CONSTRAINT "bootstrap_artifacts_bootstrapJobId_fkey"
        FOREIGN KEY ("bootstrapJobId")
        REFERENCES "bootstrap_jobs"("id")
        ON DELETE CASCADE
        ON UPDATE CASCADE;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS "bootstrap_task_runs" (
    "id" TEXT NOT NULL,
    "bootstrapJobId" TEXT NOT NULL,
    "roundNo" INTEGER NOT NULL DEFAULT 0,
    "taskType" TEXT NOT NULL,
    "assignedAgent" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "inputRefs" JSONB,
    "outputRefs" JSONB,
    "budget" JSONB,
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bootstrap_task_runs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "bootstrap_task_runs_bootstrapJobId_roundNo_taskType_idx"
ON "bootstrap_task_runs"("bootstrapJobId", "roundNo", "taskType");

CREATE INDEX IF NOT EXISTS "bootstrap_task_runs_bootstrapJobId_status_idx"
ON "bootstrap_task_runs"("bootstrapJobId", "status");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'bootstrap_task_runs_bootstrapJobId_fkey'
    ) THEN
        ALTER TABLE "bootstrap_task_runs"
        ADD CONSTRAINT "bootstrap_task_runs_bootstrapJobId_fkey"
        FOREIGN KEY ("bootstrapJobId")
        REFERENCES "bootstrap_jobs"("id")
        ON DELETE CASCADE
        ON UPDATE CASCADE;
    END IF;
END $$;
