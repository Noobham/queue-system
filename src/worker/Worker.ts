import { v4 as uuidv4 } from 'uuid';
import { jobQueue } from '../queue/JobQueue';
import { jobProcessor } from './JobProcessor';
import { config } from '../config/config';
import { logger } from '../observability/Logger';
import { metrics, MetricNames } from '../observability/Metrics';

export class Worker {
    private workerId: string;
    private isRunning: boolean = false;
    private pollInterval: NodeJS.Timeout | null = null;
    private leaseCleanupInterval: NodeJS.Timeout | null = null;

    constructor(workerId?: string) {
        this.workerId = workerId || `worker-${uuidv4()}`;
    }

    async start(): Promise<void> {
        if (this.isRunning) {
            logger.warn('Worker already running', { workerId: this.workerId });
            return;
        }

        this.isRunning = true;
        logger.info('Worker starting', { workerId: this.workerId });
        metrics.increment(MetricNames.WORKER_ACTIVE);

        // Start polling for jobs
        this.pollInterval = setInterval(() => {
            this.pollAndProcess();
        }, config.worker.pollIntervalMs);

        // Start lease cleanup (every 10 seconds)
        this.leaseCleanupInterval = setInterval(() => {
            this.cleanupExpiredLeases();
        }, 10000);

        // Process immediately on start
        this.pollAndProcess();
    }

    async stop(): Promise<void> {
        if (!this.isRunning) {
            return;
        }

        logger.info('Worker stopping', { workerId: this.workerId });
        this.isRunning = false;

        if (this.pollInterval) {
            clearInterval(this.pollInterval);
            this.pollInterval = null;
        }

        if (this.leaseCleanupInterval) {
            clearInterval(this.leaseCleanupInterval);
            this.leaseCleanupInterval = null;
        }

        metrics.decrement(MetricNames.WORKER_ACTIVE);
        logger.info('Worker stopped', { workerId: this.workerId });
    }

    private async pollAndProcess(): Promise<void> {
        if (!this.isRunning) {
            return;
        }

        try {
            // Try to lease a job
            const job = await jobQueue.leaseJob(this.workerId);

            if (!job) {
                // No jobs available
                return;
            }

            logger.info('Worker processing job', { workerId: this.workerId, jobId: job.id });

            try {
                // Process the job
                await jobProcessor.process(job);

                // Acknowledge successful completion
                await jobQueue.ackJob(job.id);
                logger.info('Worker completed job', { workerId: this.workerId, jobId: job.id });
            } catch (error) {
                // Job failed, let the queue handle retry/DLQ logic
                const errorMessage = (error as Error).message;
                logger.error('Worker job processing failed', {
                    workerId: this.workerId,
                    jobId: job.id,
                    error: errorMessage,
                });
                await jobQueue.failJob(job.id, errorMessage);
            }
        } catch (error) {
            logger.error('Worker poll error', {
                workerId: this.workerId,
                error: (error as Error).message,
            });
        }
    }

    private async cleanupExpiredLeases(): Promise<void> {
        try {
            const cleaned = await jobQueue.cleanupExpiredLeases();
            if (cleaned > 0) {
                logger.info('Worker cleaned up expired leases', { workerId: this.workerId, count: cleaned });
            }
        } catch (error) {
            logger.error('Worker lease cleanup error', {
                workerId: this.workerId,
                error: (error as Error).message,
            });
        }
    }

    getWorkerId(): string {
        return this.workerId;
    }

    isActive(): boolean {
        return this.isRunning;
    }
}
