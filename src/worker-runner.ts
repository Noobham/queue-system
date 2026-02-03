import { Worker } from './worker/Worker';
import { db } from './db/database';
import { logger } from './observability/Logger';
import { config } from './config/config';

async function startWorker() {
    try {
        // Check database connection
        const dbConnected = await db.healthCheck();
        if (!dbConnected) {
            logger.error('Failed to connect to database at startup');
            process.exit(1);
        }

        // Start worker
        const worker = new Worker();
        await worker.start();

        logger.info('Worker process started', {
            workerId: worker.getWorkerId(),
            pollInterval: config.worker.pollIntervalMs
        });

        // Graceful shutdown
        const shutdown = async () => {
            logger.info('Shutting down worker process...');
            await worker.stop();
            await db.close();
            process.exit(0);
        };

        process.on('SIGTERM', shutdown);
        process.on('SIGINT', shutdown);

    } catch (error) {
        logger.error('Failed to start worker', { error: (error as Error).message });
        process.exit(1);
    }
}

startWorker();
