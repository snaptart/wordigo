/**
 * Vercel Serverless Entry Point
 *
 * Wraps the Express app for Vercel's serverless runtime.
 * All routes are handled by the existing Express router.
 */

import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import routes from '../wordigo-backend/src/routes';

const app = express();

// Middleware
app.use(cors({
  origin: process.env.NODE_ENV === 'production'
    ? process.env.FRONTEND_URL || true
    : true,
  credentials: true,
}));
// The raw bytes are kept too: a payment webhook's signature is over the body exactly as it was sent
app.use(express.json({
  verify: (req, _res, buffer) => {
    (req as unknown as { rawBody?: Buffer }).rawBody = buffer;
  },
}));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// API routes — mounted at /api so Express routes resolve correctly
app.use('/api', routes);

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: 'Route not found',
  });
});

// Error handler
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Error:', err);
  res.status(500).json({
    success: false,
    error: err.message || 'Internal server error',
  });
});

export default app;
