import WebSocket from 'ws';
import { logger } from '../observability/Logger';
import { config } from '../config/config';

export interface JobEvent {
    type: 'job_submitted' | 'job_started' | 'job_completed' | 'job_failed' | 'job_retried';
    jobId: string;
    tenantId: string;
    timestamp: Date;
    data?: any;
}

export class WebSocketServer {
    private wss: WebSocket.Server | null = null;
    private clients: Set<WebSocket> = new Set();

    start(): void {
        this.wss = new WebSocket.Server({ port: config.server.wsPort });

        this.wss.on('connection', (ws: WebSocket) => {
            logger.info('WebSocket client connected', { clientCount: this.clients.size + 1 });
            this.clients.add(ws);

            ws.on('close', () => {
                logger.info('WebSocket client disconnected', { clientCount: this.clients.size - 1 });
                this.clients.delete(ws);
            });

            ws.on('error', (error) => {
                logger.error('WebSocket client error', { error: error.message });
                this.clients.delete(ws);
            });

            // Send initial connection confirmation
            ws.send(JSON.stringify({ type: 'connected', timestamp: new Date() }));
        });

        logger.info('WebSocket server started', { port: config.server.wsPort });
    }

    broadcast(event: JobEvent): void {
        const message = JSON.stringify(event);
        let sentCount = 0;

        this.clients.forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
                try {
                    client.send(message);
                    sentCount++;
                } catch (error) {
                    logger.error('Failed to send WebSocket message', { error: (error as Error).message });
                }
            }
        });

        logger.debug('Broadcast event to clients', { event: event.type, clientCount: sentCount });
    }

    stop(): void {
        if (this.wss) {
            this.clients.forEach((client) => {
                client.close();
            });
            this.clients.clear();

            this.wss.close(() => {
                logger.info('WebSocket server stopped');
            });
        }
    }

    getClientCount(): number {
        return this.clients.size;
    }
}

export const wsServer = new WebSocketServer();
