import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { ZodError } from 'zod';
import type { DbClient } from './db/connection.js';
import { HttpError } from './middleware/auth.js';
import { createAuthRouter } from './routes/auth.js';
import { createIssuesRouter } from './routes/issues.js';
import { createProjectsRouter } from './routes/projects.js';
import { createSprintsRouter } from './routes/sprints.js';

export function createApp(db: DbClient) {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/api/auth', createAuthRouter(db));
  app.use('/api/projects', createProjectsRouter(db));
  app.use('/api/projects/:projectId/sprints', createSprintsRouter(db));
  app.use('/api/projects/:projectId/issues', createIssuesRouter(db));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found', details: null });
  });

  const clientDistDir = path.resolve(process.cwd(), 'client', 'dist');
  if (fs.existsSync(clientDistDir)) {
    app.use(express.static(clientDistDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      res.status(400).json({
        error: 'Validation failed',
        details: err.flatten()
      });
      return;
    }

    if (err instanceof HttpError) {
      res.status(err.status).json({
        error: err.message,
        details: err.details ?? null
      });
      return;
    }

    console.error('Unhandled server error:', err);
    res.status(500).json({
      error: 'Internal server error',
      details: null
    });
  });

  return app;
}
