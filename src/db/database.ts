import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import { config } from '../config/config';
import { logger } from '../observability/Logger';

class Database {
    private pool: Pool;

    constructor() {
        this.pool = new Pool({
            connectionString: config.database.url,
            max: 20,
            idleTimeoutMillis: 30000,
            connectionTimeoutMillis: 10000,
            ssl: config.database.url.includes('localhost') ? false : { rejectUnauthorized: false },
        });

        // Log connection attempt (masking credentials)
        const maskedUrl = config.database.url.replace(/:([^:@]+)@/, ':****@');
        logger.info('Initializing database pool', {
            url: maskedUrl,
            ssl: !config.database.url.includes('localhost'),
            timeout: 10000
        });

        this.pool.on('error', (err) => {
            logger.error('Unexpected database pool error', { error: err.message });
        });
    }

    async query<T extends QueryResultRow = any>(text: string, params?: any[]): Promise<QueryResult<T>> {
        const start = Date.now();
        try {
            const result = await this.pool.query<T>(text, params);
            const duration = Date.now() - start;
            logger.debug('Executed query', { text, duration, rows: result.rowCount });
            return result;
        } catch (error) {
            logger.error('Database query error', { text, error: (error as Error).message });
            throw error;
        }
    }

    async getClient(): Promise<PoolClient> {
        return await this.pool.connect();
    }

    async transaction<T>(callback: (client: PoolClient) => Promise<T>): Promise<T> {
        const client = await this.getClient();
        try {
            await client.query('BEGIN');
            const result = await callback(client);
            await client.query('COMMIT');
            return result;
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }

    async close(): Promise<void> {
        await this.pool.end();
        logger.info('Database connection pool closed');
    }

    async healthCheck(): Promise<boolean> {
        try {
            await this.query('SELECT 1');
            return true;
        } catch (error) {
            logger.error('Database health check failed', { error: (error as Error).message });
            return false;
        }
    }
}

export const db = new Database();
