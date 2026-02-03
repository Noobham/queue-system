import { Job } from '../queue/JobQueue';
import { logger, withJobContext } from '../observability/Logger';

export class JobProcessor {
    async process(job: Job): Promise<void> {
        const log = withJobContext(job.id, job.tenantId);
        log.info('Processing job', { payload: job.payload });

        try {
            // Simulate job processing
            // In a real system, this would dispatch to different handlers based on job type
            await this.simulateWork(job);

            log.info('Job processing completed successfully');
        } catch (error) {
            log.error('Job processing failed', { error: (error as Error).message });
            throw error;
        }
    }

    private async simulateWork(job: Job): Promise<void> {
        // Simulate different job types
        const jobType = job.payload.type || 'default';
        const duration = job.payload.duration || 1000;

        // Simulate processing time
        await new Promise(resolve => setTimeout(resolve, duration));

        // Simulate random failures (10% failure rate for testing)
        if (job.payload.shouldFail || Math.random() < 0.1) {
            throw new Error('Simulated job failure');
        }

        // Log what we "did"
        logger.info('Simulated job processing', {
            jobId: job.id,
            type: jobType,
            duration,
            payload: job.payload,
        });
    }

    // Extension point for real job handlers
    async processWithHandler(job: Job, handler: (payload: any) => Promise<void>): Promise<void> {
        const log = withJobContext(job.id, job.tenantId);
        log.info('Processing job with custom handler');

        try {
            await handler(job.payload);
            log.info('Custom handler completed successfully');
        } catch (error) {
            log.error('Custom handler failed', { error: (error as Error).message });
            throw error;
        }
    }
}

export const jobProcessor = new JobProcessor();
