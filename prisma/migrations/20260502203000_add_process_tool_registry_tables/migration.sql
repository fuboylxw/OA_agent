CREATE TABLE IF NOT EXISTS "tool_registries" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "connectorId" TEXT NOT NULL,
    "processTemplateId" TEXT,
    "processCode" TEXT,
    "toolKind" TEXT NOT NULL,
    "toolName" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "description" TEXT,
    "schema" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "activeVersionId" TEXT,
    "latestVersionNo" INTEGER NOT NULL DEFAULT 0,
    "sourceType" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tool_registries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tool_registries_connectorId_toolName_key" UNIQUE ("connectorId", "toolName")
);

CREATE INDEX IF NOT EXISTS "tool_registries_tenantId_toolKind_status_idx"
ON "tool_registries"("tenantId", "toolKind", "status");

CREATE INDEX IF NOT EXISTS "tool_registries_connectorId_processCode_idx"
ON "tool_registries"("connectorId", "processCode");

CREATE INDEX IF NOT EXISTS "tool_registries_processTemplateId_idx"
ON "tool_registries"("processTemplateId");

CREATE TABLE IF NOT EXISTS "tool_versions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "connectorId" TEXT NOT NULL,
    "registryId" TEXT NOT NULL,
    "processTemplateId" TEXT,
    "versionNo" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "runtimeBundle" JSONB NOT NULL,
    "runtimeHash" TEXT NOT NULL,
    "validationState" JSONB,
    "metadata" JSONB,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tool_versions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tool_versions_registryId_versionNo_key" UNIQUE ("registryId", "versionNo")
);

CREATE INDEX IF NOT EXISTS "tool_versions_tenantId_status_idx"
ON "tool_versions"("tenantId", "status");

CREATE INDEX IF NOT EXISTS "tool_versions_connectorId_processTemplateId_idx"
ON "tool_versions"("connectorId", "processTemplateId");

CREATE TABLE IF NOT EXISTS "verification_ledgers" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "connectorId" TEXT NOT NULL,
    "registryId" TEXT NOT NULL,
    "versionId" TEXT,
    "processTemplateId" TEXT,
    "verificationType" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "summary" TEXT,
    "details" JSONB,
    "checkedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "verification_ledgers_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "verification_ledgers_tenantId_status_verificationType_idx"
ON "verification_ledgers"("tenantId", "status", "verificationType");

CREATE INDEX IF NOT EXISTS "verification_ledgers_registryId_processTemplateId_idx"
ON "verification_ledgers"("registryId", "processTemplateId");

CREATE INDEX IF NOT EXISTS "verification_ledgers_versionId_idx"
ON "verification_ledgers"("versionId");

CREATE TABLE IF NOT EXISTS "invocation_journals" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "connectorId" TEXT NOT NULL,
    "registryId" TEXT NOT NULL,
    "versionId" TEXT,
    "processTemplateId" TEXT,
    "invocationSource" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "inputPayload" JSONB,
    "outputPayload" JSONB,
    "errorMessage" TEXT,
    "traceId" TEXT,
    "invokedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invocation_journals_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "invocation_journals_tenantId_invokedAt_idx"
ON "invocation_journals"("tenantId", "invokedAt");

CREATE INDEX IF NOT EXISTS "invocation_journals_registryId_versionId_idx"
ON "invocation_journals"("registryId", "versionId");

CREATE INDEX IF NOT EXISTS "invocation_journals_traceId_idx"
ON "invocation_journals"("traceId");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'tool_registries_tenantId_fkey'
    ) THEN
        ALTER TABLE "tool_registries"
        ADD CONSTRAINT "tool_registries_tenantId_fkey"
        FOREIGN KEY ("tenantId")
        REFERENCES "tenants"("id")
        ON DELETE RESTRICT
        ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'tool_registries_connectorId_fkey'
    ) THEN
        ALTER TABLE "tool_registries"
        ADD CONSTRAINT "tool_registries_connectorId_fkey"
        FOREIGN KEY ("connectorId")
        REFERENCES "connectors"("id")
        ON DELETE CASCADE
        ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'tool_registries_processTemplateId_fkey'
    ) THEN
        ALTER TABLE "tool_registries"
        ADD CONSTRAINT "tool_registries_processTemplateId_fkey"
        FOREIGN KEY ("processTemplateId")
        REFERENCES "process_templates"("id")
        ON DELETE SET NULL
        ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'tool_versions_tenantId_fkey'
    ) THEN
        ALTER TABLE "tool_versions"
        ADD CONSTRAINT "tool_versions_tenantId_fkey"
        FOREIGN KEY ("tenantId")
        REFERENCES "tenants"("id")
        ON DELETE RESTRICT
        ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'tool_versions_connectorId_fkey'
    ) THEN
        ALTER TABLE "tool_versions"
        ADD CONSTRAINT "tool_versions_connectorId_fkey"
        FOREIGN KEY ("connectorId")
        REFERENCES "connectors"("id")
        ON DELETE CASCADE
        ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'tool_versions_registryId_fkey'
    ) THEN
        ALTER TABLE "tool_versions"
        ADD CONSTRAINT "tool_versions_registryId_fkey"
        FOREIGN KEY ("registryId")
        REFERENCES "tool_registries"("id")
        ON DELETE CASCADE
        ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'tool_versions_processTemplateId_fkey'
    ) THEN
        ALTER TABLE "tool_versions"
        ADD CONSTRAINT "tool_versions_processTemplateId_fkey"
        FOREIGN KEY ("processTemplateId")
        REFERENCES "process_templates"("id")
        ON DELETE SET NULL
        ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'verification_ledgers_tenantId_fkey'
    ) THEN
        ALTER TABLE "verification_ledgers"
        ADD CONSTRAINT "verification_ledgers_tenantId_fkey"
        FOREIGN KEY ("tenantId")
        REFERENCES "tenants"("id")
        ON DELETE RESTRICT
        ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'verification_ledgers_connectorId_fkey'
    ) THEN
        ALTER TABLE "verification_ledgers"
        ADD CONSTRAINT "verification_ledgers_connectorId_fkey"
        FOREIGN KEY ("connectorId")
        REFERENCES "connectors"("id")
        ON DELETE CASCADE
        ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'verification_ledgers_registryId_fkey'
    ) THEN
        ALTER TABLE "verification_ledgers"
        ADD CONSTRAINT "verification_ledgers_registryId_fkey"
        FOREIGN KEY ("registryId")
        REFERENCES "tool_registries"("id")
        ON DELETE CASCADE
        ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'verification_ledgers_versionId_fkey'
    ) THEN
        ALTER TABLE "verification_ledgers"
        ADD CONSTRAINT "verification_ledgers_versionId_fkey"
        FOREIGN KEY ("versionId")
        REFERENCES "tool_versions"("id")
        ON DELETE SET NULL
        ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'verification_ledgers_processTemplateId_fkey'
    ) THEN
        ALTER TABLE "verification_ledgers"
        ADD CONSTRAINT "verification_ledgers_processTemplateId_fkey"
        FOREIGN KEY ("processTemplateId")
        REFERENCES "process_templates"("id")
        ON DELETE SET NULL
        ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'invocation_journals_tenantId_fkey'
    ) THEN
        ALTER TABLE "invocation_journals"
        ADD CONSTRAINT "invocation_journals_tenantId_fkey"
        FOREIGN KEY ("tenantId")
        REFERENCES "tenants"("id")
        ON DELETE RESTRICT
        ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'invocation_journals_connectorId_fkey'
    ) THEN
        ALTER TABLE "invocation_journals"
        ADD CONSTRAINT "invocation_journals_connectorId_fkey"
        FOREIGN KEY ("connectorId")
        REFERENCES "connectors"("id")
        ON DELETE CASCADE
        ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'invocation_journals_registryId_fkey'
    ) THEN
        ALTER TABLE "invocation_journals"
        ADD CONSTRAINT "invocation_journals_registryId_fkey"
        FOREIGN KEY ("registryId")
        REFERENCES "tool_registries"("id")
        ON DELETE CASCADE
        ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'invocation_journals_versionId_fkey'
    ) THEN
        ALTER TABLE "invocation_journals"
        ADD CONSTRAINT "invocation_journals_versionId_fkey"
        FOREIGN KEY ("versionId")
        REFERENCES "tool_versions"("id")
        ON DELETE SET NULL
        ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'invocation_journals_processTemplateId_fkey'
    ) THEN
        ALTER TABLE "invocation_journals"
        ADD CONSTRAINT "invocation_journals_processTemplateId_fkey"
        FOREIGN KEY ("processTemplateId")
        REFERENCES "process_templates"("id")
        ON DELETE SET NULL
        ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'tool_registries_activeVersionId_fkey'
    ) THEN
        ALTER TABLE "tool_registries"
        ADD CONSTRAINT "tool_registries_activeVersionId_fkey"
        FOREIGN KEY ("activeVersionId")
        REFERENCES "tool_versions"("id")
        ON DELETE SET NULL
        ON UPDATE CASCADE;
    END IF;
END $$;
