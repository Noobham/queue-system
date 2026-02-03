import dotenv from 'dotenv';

dotenv.config();

interface Config {
    database: {
        url: string;
    };
    server: {
        port: number;
        wsPort: number;
    };
    worker: {
        pollIntervalMs: number;
        leaseTimeoutMs: number;
        maxRetries: number;
    };
    rateLimit: {
        maxConcurrentJobsPerTenant: number;
        maxJobsPerMinute: number;
    };
    logging: {
        level: string;
    };
}

export const config: Config = {
    database: {
        url: process.env.DATABASE_URL || 'postgresql://localhost:5432/taskqueue',
    },
    server: {
        port: parseInt(process.env.PORT || '3000', 10),
        wsPort: parseInt(process.env.WS_PORT || '3001', 10),
    },
    worker: {
        pollIntervalMs: parseInt(process.env.WORKER_POLL_INTERVAL_MS || '1000', 10),
        leaseTimeoutMs: parseInt(process.env.WORKER_LEASE_TIMEOUT_MS || '30000', 10),
        maxRetries: parseInt(process.env.WORKER_MAX_RETRIES || '3', 10),
    },
    rateLimit: {
        maxConcurrentJobsPerTenant: parseInt(process.env.MAX_CONCURRENT_JOBS_PER_TENANT || '5', 10),
        maxJobsPerMinute: parseInt(process.env.MAX_JOBS_PER_MINUTE || '10', 10),
    },
    logging: {
        level: process.env.LOG_LEVEL || 'info',
    },
};
