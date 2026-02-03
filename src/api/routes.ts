import { Router, Request, Response } from 'express';
import { jobQueue } from '../queue/JobQueue';
import { metrics } from '../observability/Metrics';
import { db } from '../db/database';
import { validateTenantId } from './middleware';
import { wsServer } from '../websocket/WebSocketServer';
import { logger } from '../observability/Logger';

const router = Router();

router.post('/jobs', validateTenantId, async (req: Request, res: Response) => {
    try {
        const { tenantId, payload, idempotencyKey, maxRetries } = req.body;

        if (!tenantId || !payload) {
            res.status(400).json({ error: 'tenantId and payload are required' });
            return;
        }

        const result = await jobQueue.submitJob({
            tenantId,
            payload,
            idempotencyKey,
            maxRetries,
        });

        if (!result.success) {
            res.status(429).json({ error: result.error });
            return;
        }

        // Broadcast job submission event
        wsServer.broadcast({
            type: 'job_submitted',
            jobId: result.jobId!,
            tenantId,
            timestamp: new Date(),
            data: { payload },
        });

        res.status(201).json({
            jobId: result.jobId,
            status: 'pending',
        });
    } catch (error) {
        logger.error('Error submitting job', { error: (error as Error).message });
        res.status(500).json({ error: 'Failed to submit job' });
    }
});

// Get job status
router.get('/jobs/:id', async (req: Request, res: Response) => {
    try {
        const jobId = req.params.id;
        const job = await jobQueue.getJobStatus(jobId);

        if (!job) {
            res.status(404).json({ error: 'Job not found' });
            return;
        }

        res.json({
            id: job.id,
            tenantId: job.tenantId,
            status: job.status,
            payload: job.payload,
            retries: job.retries,
            maxRetries: job.maxRetries,
            error: job.error,
            createdAt: job.createdAt,
            startedAt: job.startedAt,
            completedAt: job.completedAt,
        });
    } catch (error) {
        logger.error('Error getting job status', { error: (error as Error).message });
        res.status(500).json({ error: 'Failed to get job status' });
    }
});

// List jobs with filters
router.get('/jobs', async (req: Request, res: Response) => {
    try {
        const { status, tenantId, limit } = req.query;

        const jobs = await jobQueue.listJobs({
            status: status as any,
            tenantId: tenantId as string,
            limit: limit ? parseInt(limit as string, 10) : 100,
        });

        res.json({
            jobs: jobs.map(job => ({
                id: job.id,
                tenantId: job.tenantId,
                status: job.status,
                payload: job.payload,
                retries: job.retries,
                createdAt: job.createdAt,
                startedAt: job.startedAt,
                completedAt: job.completedAt,
            })),
            count: jobs.length,
        });
    } catch (error) {
        logger.error('Error listing jobs', { error: (error as Error).message });
        res.status(500).json({ error: 'Failed to list jobs' });
    }
});

// Get dead letter queue
router.get('/dlq', async (req: Request, res: Response) => {
    try {
        const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : 100;
        const dlqJobs = await jobQueue.getDLQJobs(limit);

        res.json({
            jobs: dlqJobs,
            count: dlqJobs.length,
        });
    } catch (error) {
        logger.error('Error getting DLQ', { error: (error as Error).message });
        res.status(500).json({ error: 'Failed to get DLQ' });
    }
});

// Get metrics
router.get('/metrics', async (_req: Request, res: Response) => {
    try {
        const allMetrics = metrics.getAll();

        // Also get job counts from database for accuracy
        const jobCounts = await db.query(`
      SELECT status, COUNT(*) as count
      FROM jobs
      GROUP BY status
    `);

        const countsByStatus: Record<string, number> = {};
        jobCounts.rows.forEach((row: any) => {
            countsByStatus[row.status] = parseInt(row.count, 10);
        });

        res.json({
            metrics: allMetrics,
            jobCounts: countsByStatus,
            timestamp: new Date(),
        });
    } catch (error) {
        logger.error('Error getting metrics', { error: (error as Error).message });
        res.status(500).json({ error: 'Failed to get metrics' });
    }
});

// Health check
router.get('/health', async (_req: Request, res: Response) => {
    try {
        const dbHealthy = await db.healthCheck();
        const wsConnections = wsServer.getClientCount();

        const health = {
            status: dbHealthy ? 'healthy' : 'unhealthy',
            database: dbHealthy,
            websocket: {
                connected: wsConnections,
            },
            timestamp: new Date(),
        };

        res.status(dbHealthy ? 200 : 503).json(health);
    } catch (error) {
        logger.error('Error in health check', { error: (error as Error).message });
        res.status(503).json({
            status: 'unhealthy',
            error: (error as Error).message,
        });
    }
});

export default router;
