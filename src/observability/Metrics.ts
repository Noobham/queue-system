import { db } from '../db/database';
import { logger } from './Logger';

interface Metric {
    name: string;
    value: number;
    labels?: Record<string, string>;
}

class Metrics {
    private counters: Map<string, number> = new Map();
    private persistInterval: NodeJS.Timeout | null = null;

    constructor() {
        // Persist metrics to database every 10 seconds
        this.persistInterval = setInterval(() => {
            this.persistMetrics();
        }, 10000);
    }

    increment(name: string, labels?: Record<string, string>): void {
        const key = this.getKey(name, labels);
        const current = this.counters.get(key) || 0;
        this.counters.set(key, current + 1);
    }

    decrement(name: string, labels?: Record<string, string>): void {
        const key = this.getKey(name, labels);
        const current = this.counters.get(key) || 0;
        this.counters.set(key, Math.max(0, current - 1));
    }

    set(name: string, value: number, labels?: Record<string, string>): void {
        const key = this.getKey(name, labels);
        this.counters.set(key, value);
    }

    get(name: string, labels?: Record<string, string>): number {
        const key = this.getKey(name, labels);
        return this.counters.get(key) || 0;
    }

    getAll(): Metric[] {
        const metrics: Metric[] = [];
        for (const [key, value] of this.counters.entries()) {
            const { name, labels } = this.parseKey(key);
            metrics.push({ name, value, labels });
        }
        return metrics;
    }

    private getKey(name: string, labels?: Record<string, string>): string {
        if (!labels || Object.keys(labels).length === 0) {
            return name;
        }
        const labelStr = JSON.stringify(labels);
        return `${name}:${labelStr}`;
    }

    private parseKey(key: string): { name: string; labels?: Record<string, string> } {
        const parts = key.split(':');
        if (parts.length === 1) {
            return { name: parts[0] };
        }
        return {
            name: parts[0],
            labels: JSON.parse(parts.slice(1).join(':')),
        };
    }

    private async persistMetrics(): Promise<void> {
        try {
            const metrics = this.getAll();
            for (const metric of metrics) {
                await db.query(
                    'INSERT INTO metrics (metric_name, value, labels) VALUES ($1, $2, $3)',
                    [metric.name, metric.value, metric.labels ? JSON.stringify(metric.labels) : null]
                );
            }
            logger.debug('Persisted metrics to database', { count: metrics.length });
        } catch (error) {
            logger.error('Failed to persist metrics', { error: (error as Error).message });
        }
    }

    async getHistoricalMetrics(
        name: string,
        since: Date,
        labels?: Record<string, string>
    ): Promise<Array<{ value: number; timestamp: Date }>> {
        try {
            const query = labels
                ? 'SELECT value, timestamp FROM metrics WHERE metric_name = $1 AND labels = $2 AND timestamp >= $3 ORDER BY timestamp'
                : 'SELECT value, timestamp FROM metrics WHERE metric_name = $1 AND timestamp >= $2 ORDER BY timestamp';

            const params = labels
                ? [name, JSON.stringify(labels), since]
                : [name, since];

            const result = await db.query<{ value: number; timestamp: Date }>(query, params);
            return result.rows;
        } catch (error) {
            logger.error('Failed to fetch historical metrics', { error: (error as Error).message });
            return [];
        }
    }

    stop(): void {
        if (this.persistInterval) {
            clearInterval(this.persistInterval);
            this.persistInterval = null;
        }
    }
}

export const metrics = new Metrics();

// Metric names
export const MetricNames = {
    JOBS_SUBMITTED: 'jobs_submitted',
    JOBS_COMPLETED: 'jobs_completed',
    JOBS_FAILED: 'jobs_failed',
    JOBS_RETRIED: 'jobs_retried',
    JOBS_DLQ: 'jobs_dlq',
    JOBS_PENDING: 'jobs_pending',
    JOBS_RUNNING: 'jobs_running',
    RATE_LIMIT_EXCEEDED: 'rate_limit_exceeded',
    WORKER_ACTIVE: 'worker_active',
};
