-- CloudBase feature foundation: Supabase-style Storage/Functions and Firebase-style Realtime.
-- This is control-plane metadata only. Actual file bytes belong in R2 (or another object store).
-- Apply after 001_platform_core.sql. Never expose these tables without project-owner checks in the API.

CREATE TABLE IF NOT EXISTS storage_buckets (
  id UUID PRIMARY KEY,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  file_size_limit BIGINT,
  allowed_mime_types TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT storage_buckets_project_name_unique UNIQUE (project_id, name),
  CONSTRAINT storage_buckets_size_nonnegative CHECK (file_size_limit IS NULL OR file_size_limit >= 0)
);
CREATE INDEX IF NOT EXISTS storage_buckets_project_idx ON storage_buckets(project_id);

CREATE TABLE IF NOT EXISTS storage_objects (
  id UUID PRIMARY KEY,
  bucket_id UUID NOT NULL REFERENCES storage_buckets(id) ON DELETE CASCADE,
  object_key TEXT NOT NULL,
  content_type VARCHAR(255),
  size_bytes BIGINT NOT NULL DEFAULT 0,
  etag VARCHAR(255),
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT storage_objects_size_nonnegative CHECK (size_bytes >= 0),
  CONSTRAINT storage_objects_bucket_key_unique UNIQUE (bucket_id, object_key)
);
CREATE INDEX IF NOT EXISTS storage_objects_bucket_created_idx ON storage_objects(bucket_id, created_at DESC);

CREATE TABLE IF NOT EXISTS realtime_events (
  id BIGSERIAL PRIMARY KEY,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  topic VARCHAR(200) NOT NULL,
  event_name VARCHAR(100) NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours')
);
CREATE INDEX IF NOT EXISTS realtime_events_project_topic_idx ON realtime_events(project_id, topic, id DESC);
CREATE INDEX IF NOT EXISTS realtime_events_expiry_idx ON realtime_events(expires_at);

CREATE TABLE IF NOT EXISTS function_deployments (
  id UUID PRIMARY KEY,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  slug VARCHAR(100) NOT NULL,
  runtime VARCHAR(40) NOT NULL DEFAULT 'workerd',
  source_bundle_key TEXT NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'draft',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT function_deployments_project_slug_unique UNIQUE (project_id, slug),
  CONSTRAINT function_deployments_status_check CHECK (status IN ('draft', 'deploying', 'active', 'failed', 'disabled')),
  CONSTRAINT function_deployments_version_positive CHECK (version > 0)
);
CREATE INDEX IF NOT EXISTS function_deployments_project_idx ON function_deployments(project_id);

CREATE TABLE IF NOT EXISTS project_secrets (
  id UUID PRIMARY KEY,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  secret_name VARCHAR(100) NOT NULL,
  encrypted_value TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT project_secrets_project_name_unique UNIQUE (project_id, secret_name)
);
CREATE INDEX IF NOT EXISTS project_secrets_project_idx ON project_secrets(project_id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(120) NOT NULL,
  resource_type VARCHAR(80),
  resource_id TEXT,
  details JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS audit_logs_project_created_idx ON audit_logs(project_id, created_at DESC);
