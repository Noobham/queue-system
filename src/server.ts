import express from 'express';
import cors from 'cors';
import { config } from './config/config';
import { db } from './db/database';
import { logger } from './observability/Logger';
import { traceIdMiddleware, requestLogger, errorHandler } from './api/middleware';
import routes from './api/routes';
import { wsServer } from './websocket/WebSocketServer';

async function startServer() {
    try {
        // Check database connection
        const dbConnected = await db.healthCheck();
        if (!dbConnected) {
            logger.error('Failed to connect to database at startup');
            process.exit(1);
        }

        const app = express();

        // Middleware
        app.use(cors());
        app.use(express.json());
        app.use(traceIdMiddleware);
        app.use(requestLogger);

        // Routes
        app.use('/api', routes);

        // Error handling
        app.use(errorHandler);

        // Start WebSocket Server
        wsServer.start();

        // Start HTTP Server
        app.listen(config.server.port, () => {
            logger.info('Server started', {
                port: config.server.port,
                env: process.env.NODE_ENV || 'development'
            });
        });

        // Graceful shutdown
        const shutdown = async () => {
            logger.info('Shutting down server...');
            wsServer.stop();
            await db.close();
            process.exit(0);
        };

        process.on('SIGTERM', shutdown);
        process.on('SIGINT', shutdown);

    } catch (error) {
        logger.error('Failed to start server', { error: (error as Error).message });
        process.exit(1);
    }
}

startServer();
