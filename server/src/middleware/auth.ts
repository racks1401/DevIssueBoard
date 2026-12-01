import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { DbClient } from '../db/connection.js';

export type ProjectRole = 'admin' | 'member' | 'viewer';

export interface AuthUser {
  id: number;
  name: string;
  email: string;
}

export interface ProjectMembership {
  projectId: number;
  userId: number;
  role: ProjectRole;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      membership?: ProjectMembership;
    }
  }
}

export class HttpError extends Error {
  status: number;
  details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.details = details;
  }
}

const JWT_SECRET = process.env.JWT_SECRET ?? 'devissueboard-local-secret-key';
const JWT_EXPIRES_IN = '7d';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) {
    return false;
  }
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) {
    return false;
  }
  const expected = Buffer.from(keyHex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) {
    return false;
  }
  return crypto.timingSafeEqual(expected, actual);
}

export function signToken(user: AuthUser): string {
  return jwt.sign({ sub: user.id, email: user.email, name: user.name }, JWT_SECRET, {
    expiresIn: JWT_EXPIRES_IN
  });
}

export function verifyToken(token: string): AuthUser {
  const decoded = jwt.verify(token, JWT_SECRET);
  if (typeof decoded !== 'object' || decoded === null || !decoded.sub) {
    throw new HttpError(401, 'Invalid authentication token');
  }
  const id = Number(decoded.sub);
  if (!Number.isInteger(id) || id <= 0) {
    throw new HttpError(401, 'Invalid authentication token');
  }
  return {
    id,
    email: String((decoded as jwt.JwtPayload).email ?? ''),
    name: String((decoded as jwt.JwtPayload).name ?? '')
  };
}

export function requireAuth(db: DbClient) {
  const findUserStmt = db.prepare('SELECT id, name, email FROM users WHERE id = ?');

  return (req: Request, _res: Response, next: NextFunction): void => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      next(new HttpError(401, 'Missing or invalid authorization header'));
      return;
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      next(new HttpError(401, 'Missing authentication token'));
      return;
    }

    try {
      const payload = verifyToken(token);
      const user = findUserStmt.get(payload.id) as AuthUser | undefined;
      if (!user) {
        next(new HttpError(401, 'User account no longer exists'));
        return;
      }
      req.user = user;
      next();
    } catch (err) {
      if (err instanceof HttpError) {
        next(err);
        return;
      }
      next(new HttpError(401, 'Invalid or expired authentication token'));
    }
  };
}

export function requireProjectMember(db: DbClient, allowedRoles?: ProjectRole[]) {
  const findProjectStmt = db.prepare('SELECT id FROM projects WHERE id = ?');
  const findMemberStmt = db.prepare(
    'SELECT project_id AS projectId, user_id AS userId, role FROM project_members WHERE project_id = ? AND user_id = ?'
  );

  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new HttpError(401, 'Authentication required'));
      return;
    }

    const rawId = req.params.projectId ?? req.params.id;
    const projectId = Number(rawId);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      next(new HttpError(400, 'Invalid project id', { param: rawId }));
      return;
    }

    const project = findProjectStmt.get(projectId) as { id: number } | undefined;
    if (!project) {
      next(new HttpError(404, 'Project not found'));
      return;
    }

    const membership = findMemberStmt.get(projectId, req.user.id) as ProjectMembership | undefined;
    if (!membership) {
      next(new HttpError(403, 'You do not have access to this project'));
      return;
    }

    if (allowedRoles && !allowedRoles.includes(membership.role)) {
      next(
        new HttpError(403, 'Insufficient project permissions', {
          requiredRoles: allowedRoles,
          currentRole: membership.role
        })
      );
      return;
    }

    req.membership = membership;
    next();
  };
}
