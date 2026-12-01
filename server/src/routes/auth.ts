import { Router } from 'express';
import type { DbClient } from '../db/connection.js';
import {
  HttpError,
  hashPassword,
  requireAuth,
  signToken,
  verifyPassword,
  type AuthUser
} from '../middleware/auth.js';
import { loginSchema, registerSchema } from '../validators/schemas.js';

export function createAuthRouter(db: DbClient): Router {
  const router = Router();

  router.post('/register', (req, res, next) => {
    try {
      const input = registerSchema.parse(req.body);
      const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(input.email);
      if (existing) {
        throw new HttpError(409, 'Email is already registered', { email: input.email });
      }

      const passwordHash = hashPassword(input.password);
      const result = db
        .prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)')
        .run(input.name, input.email, passwordHash);

      const user: AuthUser = {
        id: Number(result.lastInsertRowid),
        name: input.name,
        email: input.email
      };
      const token = signToken(user);
      res.status(201).json({ token, user });
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', (req, res, next) => {
    try {
      const input = loginSchema.parse(req.body);
      const row = db
        .prepare('SELECT id, name, email, password_hash FROM users WHERE email = ?')
        .get(input.email) as (AuthUser & { password_hash: string }) | undefined;

      if (!row || !verifyPassword(input.password, row.password_hash)) {
        throw new HttpError(401, 'Invalid email or password');
      }

      const user: AuthUser = { id: row.id, name: row.name, email: row.email };
      const token = signToken(user);
      res.json({ token, user });
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', requireAuth(db), (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
