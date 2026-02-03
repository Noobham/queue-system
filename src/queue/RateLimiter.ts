import { db } from '../db/database';
import { config } from '../config/config';
import { logger } from '../observability/Logger';
import { metrics, MetricNames } from '../observability/Metrics';

export class RateLimiter {
    async checkConcurrentLimit(tenantId: string): Promise<boolean> {
        try {
            const result = await db.query<{ count: string }>(
                'SELECT COUNT(*) as count FROM jobs WHERE tenant_id = $1 AND status = $2',
                [tenantId, 'running']
            );

            const runningJobs = parseInt(result.rows[0].count, 10);
            const limit = config.rateLimit.maxConcurrentJobsPerTenant;

            if (runningJobs >= limit) {
                logger.warn('Concurrent job limit exceeded', { tenantId, runningJobs, limit });
                metrics.increment(MetricNames.RATE_LIMIT_EXCEEDED, { type: 'concurrent', tenantId });
                return false;
            }

            return true;
        } catch (error) {
            logger.error('Error checking concurrent limit', { tenantId, error: (error as Error).message });
            throw error;
        }
    }

    async checkSubmissionRate(tenantId: string): Promise<boolean> {
        try {
            const now = new Date();
            const windowStart = new Date(now.getTime() - 60000); // 1 minute ago

            // Get or create rate limit entry
            const result = await db.query<{ job_count: number }>(
                `INSERT INTO rate_limits (tenant_id, window_start, job_count)
         VALUES ($1, $2, 1)
         ON CONFLICT (tenant_id, window_start)
         DO UPDATE SET job_count = rate_limits.job_count + 1
         RETURNING job_count`,
                [tenantId, windowStart]
            );

            const jobCount = result.rows[0].job_count;
            const limit = config.rateLimit.maxJobsPerMinute;

            if (jobCount > limit) {
                logger.warn('Submission rate limit exceeded', { tenantId, jobCount, limit });
                metrics.increment(MetricNames.RATE_LIMIT_EXCEEDED, { type: 'submission', tenantId });
                return false;
            }

            // Clean up old rate limit entries (older than 2 minutes)
            await db.query(
                'DELETE FROM rate_limits WHERE window_start < $1',
                [new Date(now.getTime() - 120000)]
            );

            return true;
        } catch (error) {
            logger.error('Error checking submission rate', { tenantId, error: (error as Error).message });
            throw error;
        }
    }

    async checkLimits(tenantId: string): Promise<{ allowed: boolean; reason?: string }> {
        const concurrentAllowed = await this.checkConcurrentLimit(tenantId);
        if (!concurrentAllowed) {
            return {
                allowed: false,
                reason: `Concurrent job limit exceeded (max ${config.rateLimit.maxConcurrentJobsPerTenant})`,
            };
        }

        const rateAllowed = await this.checkSubmissionRate(tenantId);
        if (!rateAllowed) {
            return {
                allowed: false,
                reason: `Submission rate limit exceeded (max ${config.rateLimit.maxJobsPerMinute} jobs/minute)`,
            };
        }

        return { allowed: true };
    }
}

export const rateLimiter = new RateLimiter();
