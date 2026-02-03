-- Task Queue System Database Schema

-- Jobs table: stores all job information
CREATE TABLE IF NOT EXISTS jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id VARCHAR(255) NOT NULL,
    payload JSONB NOT NULL,
    status VARCHAR(50) NOT NULL DEFAULT 'pending',
    idempotency_key VARCHAR(255),
    retries INTEGER NOT NULL DEFAULT 0,
    max_retries INTEGER NOT NULL DEFAULT 3,
    worker_id VARCHAR(255),
    lease_expires_at TIMESTAMP,
    error TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    started_at TIMESTAMP,
    completed_at TIMESTAMP,
    CONSTRAINT unique_idempotency_key UNIQUE (tenant_id, idempotency_key)
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
CREATE INDEX IF NOT EXISTS idx_jobs_tenant_id ON jobs(tenant_id);
CREATE INDEX IF NOT EXISTS idx_jobs_created_at ON jobs(created_at);
CREATE INDEX IF NOT EXISTS idx_jobs_lease_expires ON jobs(lease_expires_at) WHERE status = 'running';

-- Dead Letter Queue: stores jobs that failed after max retries
CREATE TABLE IF NOT EXISTS dead_letter_queue (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id UUID NOT NULL,
    tenant_id VARCHAR(255) NOT NULL,
    original_payload JSONB NOT NULL,
    failure_reason TEXT,
    retries_attempted INTEGER NOT NULL,
    failed_at TIMESTAMP NOT NULL DEFAULT NOW(),
    FOREIGN KEY (job_id) REFERENCES jobs(id)
);

CREATE INDEX IF NOT EXISTS idx_dlq_tenant_id ON dead_letter_queue(tenant_id);
CREATE INDEX IF NOT EXISTS idx_dlq_failed_at ON dead_letter_queue(failed_at);

-- Metrics table: stores system metrics
CREATE TABLE IF NOT EXISTS metrics (
    id SERIAL PRIMARY KEY,
    metric_name VARCHAR(255) NOT NULL,
    value BIGINT NOT NULL,
    labels JSONB,
    timestamp TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_metrics_name_timestamp ON metrics(metric_name, timestamp);

-- Rate limits table: tracks job submission rates per tenant
CREATE TABLE IF NOT EXISTS rate_limits (
    id SERIAL PRIMARY KEY,
    tenant_id VARCHAR(255) NOT NULL,
    window_start TIMESTAMP NOT NULL,
    job_count INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT unique_tenant_window UNIQUE (tenant_id, window_start)
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_tenant ON rate_limits(tenant_id, window_start);

-- Function to clean up expired leases (jobs stuck in running state)
CREATE OR REPLACE FUNCTION cleanup_expired_leases()
RETURNS INTEGER AS $$
DECLARE
    updated_count INTEGER;
BEGIN
    UPDATE jobs
    SET status = 'pending',
        worker_id = NULL,
        lease_expires_at = NULL
    WHERE status = 'running'
      AND lease_expires_at < NOW();
    
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    RETURN updated_count;
END;
$$ LANGUAGE plpgsql;

-- Create a view for job statistics
CREATE OR REPLACE VIEW job_stats AS
SELECT
    tenant_id,
    status,
    COUNT(*) as count,
    AVG(EXTRACT(EPOCH FROM (completed_at - created_at))) as avg_duration_seconds
FROM jobs
GROUP BY tenant_id, status;
