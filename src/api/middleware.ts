import { Request, Response, NextFunction } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../observability/Logger';

// Add trace ID to all requests
export function traceIdMiddleware(req: Request, res: Response, next: NextFunction): void {
    const traceId = req.headers['x-trace-id'] as string || uuidv4();
    (req as any).traceId = traceId;
    res.setHeader('X-Trace-Id', traceId);
    next();
}

// Request logging
export function requestLogger(req: Request, res: Response, next: NextFunction): void {
    const start = Date.now();
    const traceId = (req as any).traceId;

    res.on('finish', () => {
        const duration = Date.now() - start;
        logger.info('HTTP Request', {
            traceId,
            method: req.method,
            path: req.path,
            statusCode: res.statusCode,
            duration,
        });
    });

    next();
}

// Error handling
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: Error, req: Request, res: Response, _next: NextFunction): void {
    const traceId = (req as any).traceId;
    logger.error('Request error', {
        traceId,
        error: err.message,
        stack: err.stack,
        path: req.path,
    });

    res.status(500).json({
        error: 'Internal server error',
        traceId,
    });
}

// Tenant ID validation
export function validateTenantId(req: Request, res: Response, next: NextFunction): void {
    const tenantId = req.body.tenantId || req.query.tenantId;

    if (!tenantId) {
        res.status(400).json({ error: 'tenantId is required' });
        return;
    }

    (req as any).tenantId = tenantId;
    next();
}
