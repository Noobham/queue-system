import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/database';
import { config } from '../config/config';
import { logger, withJobContext } from '../observability/Logger';
import { metrics, MetricNames } from '../observability/Metrics';
import { rateLimiter } from './RateLimiter';

export type JobStatus = 'pending' | 'running' | 'completed' | 'failed';

export interface Job {
    id: string;
    tenantId: string;
    payload: any;
    status: JobStatus;
    idempotencyKey?: string;
    retries: number;
    maxRetries: number;
    workerId?: string;
    leaseExpiresAt?: Date;
    error?: string;
    createdAt: Date;
    startedAt?: Date;
    completedAt?: Date;
}

export interface SubmitJobParams {
    tenantId: string;
    payload: any;
    idempotencyKey?: string;
    maxRetries?: number;
}

export class JobQueue {
    async submitJob(params: SubmitJobParams): Promise<{ success: boolean; jobId?: string; error?: string }> {
        const { tenantId, payload, idempotencyKey, maxRetries = config.worker.maxRetries } = params;
        const traceId = uuidv4();
        const log = logger.child({ traceId, tenantId });

        try {
            // Check rate limits
            const rateLimitCheck = await rateLimiter.checkLimits(tenantId);
            if (!rateLimitCheck.allowed) {
                log.warn('Job submission rejected due to rate limit', { reason: rateLimitCheck.reason });
                return { success: false, error: rateLimitCheck.reason };
            }

            // Check for duplicate job (idempotency)
            if (idempotencyKey) {
                const existing = await db.query<Job>(
                    'SELECT id FROM jobs WHERE tenant_id = $1 AND idempotency_key = $2',
                    [tenantId, idempotencyKey]
                );

                if (existing.rows.length > 0) {
                    const existingJobId = existing.rows[0].id;
                    log.info('Duplicate job submission detected, returning existing job', { jobId: existingJobId });
                    return { success: true, jobId: existingJobId };
                }
            }

            // Insert new job
            const result = await db.query<Job>(
                `INSERT INTO jobs (tenant_id, payload, idempotency_key, max_retries, status)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
                [tenantId, JSON.stringify(payload), idempotencyKey, maxRetries, 'pending']
            );

            const jobId = result.rows[0].id;
            log.info('Job submitted successfully', { jobId });
            metrics.increment(MetricNames.JOBS_SUBMITTED, { tenantId });
            metrics.increment(MetricNames.JOBS_PENDING);

            return { success: true, jobId };
        } catch (error) {
            log.error('Failed to submit job', { error: (error as Error).message });
            return { success: false, error: (error as Error).message };
        }
    }

    async getJobStatus(jobId: string): Promise<Job | null> {
        try {
            const result = await db.query<Job>(
                'SELECT * FROM jobs WHERE id = $1',
                [jobId]
            );

            if (result.rows.length === 0) {
                return null;
            }

            const job = result.rows[0];
            // Parse JSON payload
            if (typeof job.payload === 'string') {
                job.payload = JSON.parse(job.payload);
            }

            return job;
        } catch (error) {
            logger.error('Failed to get job status', { jobId, error: (error as Error).message });
            throw error;
        }
    }

    async leaseJob(workerId: string): Promise<Job | null> {
        try {
            const leaseTimeout = new Date(Date.now() + config.worker.leaseTimeoutMs);

            // Use FOR UPDATE SKIP LOCKED for atomic job claiming
            const result = await db.query<Job>(
                `UPDATE jobs
         SET status = $1, worker_id = $2, lease_expires_at = $3, started_at = NOW()
         WHERE id = (
           SELECT id FROM jobs
           WHERE status = $4
           ORDER BY created_at ASC
           FOR UPDATE SKIP LOCKED
           LIMIT 1
         )
         RETURNING *`,
                ['running', workerId, leaseTimeout, 'pending']
            );

            if (result.rows.length === 0) {
                return null;
            }

            const job = result.rows[0];
            if (typeof job.payload === 'string') {
                job.payload = JSON.parse(job.payload);
            }

            const log = withJobContext(job.id, job.tenantId);
            log.info('Job leased by worker', { workerId });

            metrics.decrement(MetricNames.JOBS_PENDING);
            metrics.increment(MetricNames.JOBS_RUNNING);

            return job;
        } catch (error) {
            logger.error('Failed to lease job', { workerId, error: (error as Error).message });
            throw error;
        }
    }

    async ackJob(jobId: string): Promise<void> {
        try {
            const job = await this.getJobStatus(jobId);
            if (!job) {
                throw new Error('Job not found');
            }

            await db.query(
                `UPDATE jobs
         SET status = $1, completed_at = NOW(), lease_expires_at = NULL
         WHERE id = $2`,
                ['completed', jobId]
            );

            const log = withJobContext(jobId, job.tenantId);
            log.info('Job completed successfully');

            metrics.decrement(MetricNames.JOBS_RUNNING);
            metrics.increment(MetricNames.JOBS_COMPLETED, { tenantId: job.tenantId });
        } catch (error) {
            logger.error('Failed to acknowledge job', { jobId, error: (error as Error).message });
            throw error;
        }
    }

    async failJob(jobId: string, error: string): Promise<void> {
        try {
            const job = await this.getJobStatus(jobId);
            if (!job) {
                throw new Error('Job not found');
            }

            const log = withJobContext(jobId, job.tenantId);

            // Check if we should retry or move to DLQ
            if (job.retries < job.maxRetries) {
                // Retry the job
                await db.query(
                    `UPDATE jobs
           SET status = $1, retries = retries + 1, error = $2, lease_expires_at = NULL, worker_id = NULL
           WHERE id = $3`,
                    ['pending', error, jobId]
                );

                log.warn('Job failed, will retry', { retries: job.retries + 1, maxRetries: job.maxRetries, error });

                metrics.decrement(MetricNames.JOBS_RUNNING);
                metrics.increment(MetricNames.JOBS_PENDING);
                metrics.increment(MetricNames.JOBS_RETRIED, { tenantId: job.tenantId });
            } else {
                // Move to DLQ
                await db.transaction(async (client) => {
                    await client.query(
                        `UPDATE jobs
             SET status = $1, error = $2, completed_at = NOW(), lease_expires_at = NULL
             WHERE id = $3`,
                        ['failed', error, jobId]
                    );

                    await client.query(
                        `INSERT INTO dead_letter_queue (job_id, tenant_id, original_payload, failure_reason, retries_attempted)
             VALUES ($1, $2, $3, $4, $5)`,
                        [jobId, job.tenantId, JSON.stringify(job.payload), error, job.retries]
                    );
                });

                log.error('Job failed permanently, moved to DLQ', { retries: job.retries, error });

                metrics.decrement(MetricNames.JOBS_RUNNING);
                metrics.increment(MetricNames.JOBS_FAILED, { tenantId: job.tenantId });
                metrics.increment(MetricNames.JOBS_DLQ, { tenantId: job.tenantId });
            }
        } catch (error) {
            logger.error('Failed to fail job', { jobId, error: (error as Error).message });
            throw error;
        }
    }

    async listJobs(filters?: { status?: JobStatus; tenantId?: string; limit?: number }): Promise<Job[]> {
        try {
            let query = 'SELECT * FROM jobs WHERE 1=1';
            const params: any[] = [];
            let paramIndex = 1;

            if (filters?.status) {
                query += ` AND status = $${paramIndex++}`;
                params.push(filters.status);
            }

            if (filters?.tenantId) {
                query += ` AND tenant_id = $${paramIndex++}`;
                params.push(filters.tenantId);
            }

            query += ' ORDER BY created_at DESC';

            if (filters?.limit) {
                query += ` LIMIT $${paramIndex++}`;
                params.push(filters.limit);
            }

            const result = await db.query<Job>(query, params);

            return result.rows.map(job => {
                if (typeof job.payload === 'string') {
                    job.payload = JSON.parse(job.payload);
                }
                return job;
            });
        } catch (error) {
            logger.error('Failed to list jobs', { error: (error as Error).message });
            throw error;
        }
    }

    async getDLQJobs(limit: number = 100): Promise<any[]> {
        try {
            const result = await db.query(
                `SELECT * FROM dead_letter_queue
         ORDER BY failed_at DESC
         LIMIT $1`,
                [limit]
            );

            return result.rows.map(row => {
                if (typeof row.original_payload === 'string') {
                    row.original_payload = JSON.parse(row.original_payload);
                }
                return row;
            });
        } catch (error) {
            logger.error('Failed to get DLQ jobs', { error: (error as Error).message });
            throw error;
        }
    }

    async cleanupExpiredLeases(): Promise<number> {
        try {
            const result = await db.query(
                `UPDATE jobs
         SET status = $1, worker_id = NULL, lease_expires_at = NULL
         WHERE status = $2 AND lease_expires_at < NOW()
         RETURNING id`,
                ['pending', 'running']
            );

            const count = result.rowCount || 0;
            if (count > 0) {
                logger.warn('Cleaned up expired leases', { count });
                metrics.increment(MetricNames.JOBS_PENDING);
                metrics.decrement(MetricNames.JOBS_RUNNING);
            }

            return count;
        } catch (error) {
            logger.error('Failed to cleanup expired leases', { error: (error as Error).message });
            throw error;
        }
    }
}

export const jobQueue = new JobQueue();
