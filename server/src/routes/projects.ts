import { Router } from 'express';
import type { DbClient } from '../db/connection.js';
import { withTransaction } from '../db/connection.js';
import {
  HttpError,
  requireAuth,
  requireProjectMember
} from '../middleware/auth.js';
import {
  addMemberSchema,
  createLabelSchema,
  createProjectSchema,
  workflowConfigSchema
} from '../validators/schemas.js';
import {
  getProjectWorkflowConfig,
  updateProjectWorkflowConfig
} from '../services/workflowService.js';
import { getProjectVelocityAnalytics } from '../services/analyticsService.js';

export function createProjectsRouter(db: DbClient): Router {
  const router = Router();
  router.use(requireAuth(db));

  router.get('/', (req, res, next) => {
    try {
      const projects = db
        .prepare(
          `SELECT p.id, p.project_key AS projectKey, p.name, p.description,
                  p.next_issue_seq AS nextIssueSeq, p.created_by AS createdBy,
                  p.created_at AS createdAt, pm.role,
                  (SELECT COUNT(*) FROM issues i WHERE i.project_id = p.id) AS issueCount,
                  (SELECT COUNT(*) FROM project_members m WHERE m.project_id = p.id) AS memberCount
           FROM projects p
           JOIN project_members pm ON pm.project_id = p.id
           WHERE pm.user_id = ?
           ORDER BY p.created_at DESC, p.id DESC`
        )
        .all(req.user!.id);
      res.json({ projects });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', (req, res, next) => {
    try {
      const input = createProjectSchema.parse(req.body);
      const duplicate = db
        .prepare('SELECT id FROM projects WHERE project_key = ?')
        .get(input.projectKey);
      if (duplicate) {
        throw new HttpError(409, 'Project key already exists', { projectKey: input.projectKey });
      }

      const project = withTransaction(db, () => {
        const result = db
          .prepare(
            'INSERT INTO projects (project_key, name, description, created_by) VALUES (?, ?, ?, ?)'
          )
          .run(input.projectKey, input.name, input.description, req.user!.id);

        const projectId = Number(result.lastInsertRowid);
        db.prepare(
          'INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)'
        ).run(projectId, req.user!.id, 'admin');

        return db
          .prepare(
            `SELECT id, project_key AS projectKey, name, description,
                    next_issue_seq AS nextIssueSeq, created_by AS createdBy,
                    created_at AS createdAt
             FROM projects WHERE id = ?`
          )
          .get(projectId) as Record<string, unknown>;
      });

      res.status(201).json({
        project: {
          ...project,
          role: 'admin',
          issueCount: 0,
          memberCount: 1
        }
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:projectId', requireProjectMember(db), (req, res, next) => {
    try {
      const projectId = req.membership!.projectId;
      const project = db
        .prepare(
          `SELECT id, project_key AS projectKey, name, description,
                  next_issue_seq AS nextIssueSeq, created_by AS createdBy,
                  created_at AS createdAt
           FROM projects WHERE id = ?`
        )
        .get(projectId) as Record<string, unknown>;

      const members = db
        .prepare(
          `SELECT u.id, u.name, u.email, pm.role, pm.created_at AS joinedAt
           FROM project_members pm
           JOIN users u ON u.id = pm.user_id
           WHERE pm.project_id = ?
           ORDER BY CASE pm.role WHEN 'admin' THEN 0 WHEN 'member' THEN 1 ELSE 2 END, u.name ASC`
        )
        .all(projectId);

      const labels = db
        .prepare(
          'SELECT id, project_id AS projectId, name, color FROM labels WHERE project_id = ? ORDER BY name ASC'
        )
        .all(projectId);

      res.json({
        project: {
          ...project,
          role: req.membership!.role
        },
        members,
        labels
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:projectId/members', requireProjectMember(db), (req, res, next) => {
    try {
      const members = db
        .prepare(
          `SELECT u.id, u.name, u.email, pm.role, pm.created_at AS joinedAt
           FROM project_members pm
           JOIN users u ON u.id = pm.user_id
           WHERE pm.project_id = ?
           ORDER BY CASE pm.role WHEN 'admin' THEN 0 WHEN 'member' THEN 1 ELSE 2 END, u.name ASC`
        )
        .all(req.membership!.projectId);
      res.json({ members });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/:projectId/members',
    requireProjectMember(db, ['admin']),
    (req, res, next) => {
      try {
        const input = addMemberSchema.parse(req.body);
        const projectId = req.membership!.projectId;

        const targetUser = db
          .prepare('SELECT id, name, email FROM users WHERE email = ?')
          .get(input.email) as { id: number; name: string; email: string } | undefined;

        if (!targetUser) {
          throw new HttpError(404, 'User not found with that email', { email: input.email });
        }

        const existing = db
          .prepare('SELECT role FROM project_members WHERE project_id = ? AND user_id = ?')
          .get(projectId, targetUser.id);

        if (existing) {
          throw new HttpError(409, 'User is already a member of this project', {
            email: input.email
          });
        }

        db.prepare(
          'INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)'
        ).run(projectId, targetUser.id, input.role);

        res.status(201).json({
          member: {
            id: targetUser.id,
            name: targetUser.name,
            email: targetUser.email,
            role: input.role
          }
        });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/:projectId/labels', requireProjectMember(db), (req, res, next) => {
    try {
      const labels = db
        .prepare(
          'SELECT id, project_id AS projectId, name, color FROM labels WHERE project_id = ? ORDER BY name ASC'
        )
        .all(req.membership!.projectId);
      res.json({ labels });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/:projectId/labels',
    requireProjectMember(db, ['admin', 'member']),
    (req, res, next) => {
      try {
        const input = createLabelSchema.parse(req.body);
        const projectId = req.membership!.projectId;
        const existing = db
          .prepare('SELECT id FROM labels WHERE project_id = ? AND LOWER(name) = LOWER(?)')
          .get(projectId, input.name);

        if (existing) {
          throw new HttpError(409, 'Label with this name already exists', { name: input.name });
        }

        const result = db
          .prepare('INSERT INTO labels (project_id, name, color) VALUES (?, ?, ?)')
          .run(projectId, input.name, input.color.toUpperCase());

        const label = db
          .prepare('SELECT id, project_id AS projectId, name, color FROM labels WHERE id = ?')
          .get(Number(result.lastInsertRowid));
        res.status(201).json({ label });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/:projectId/workflow', requireProjectMember(db), (req, res, next) => {
    try {
      const config = getProjectWorkflowConfig(db, req.membership!.projectId);
      res.json(config);
    } catch (err) {
      next(err);
    }
  });

  router.put(
    '/:projectId/workflow',
    requireProjectMember(db, ['admin']),
    (req, res, next) => {
      try {
        const input = workflowConfigSchema.parse(req.body);
        const config = updateProjectWorkflowConfig(db, req.membership!.projectId, input);
        res.json(config);
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/:projectId/analytics', requireProjectMember(db), (req, res, next) => {
    try {
      const report = getProjectVelocityAnalytics(db, req.membership!.projectId);
      res.json(report);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
