import { Router } from 'express';
import type { DbClient } from '../db/connection.js';
import { HttpError, requireAuth, requireProjectMember } from '../middleware/auth.js';
import {
  addIssueComment,
  bulkUpdateIssues,
  createIssue,
  deleteIssueByKey,
  getIssueDetailByKey,
  listIssues,
  updateIssueByKey
} from '../services/issueService.js';
import {
  addIssueDependency,
  removeIssueDependency
} from '../services/workflowService.js';
import {
  bulkUpdateIssuesSchema,
  createCommentSchema,
  createIssueSchema,
  dependencySchema,
  issueQuerySchema,
  updateIssueSchema
} from '../validators/schemas.js';

export function createIssuesRouter(db: DbClient): Router {
  const router = Router({ mergeParams: true });
  router.use(requireAuth(db), requireProjectMember(db));

  router.get('/', (req, res, next) => {
    try {
      const filters = issueQuerySchema.parse(req.query);
      const issues = listIssues(db, req.membership!.projectId, {
        ...filters,
        currentUserId: req.user!.id
      });
      res.json({ issues });
    } catch (err) {
      next(err);
    }
  });

  router.post('/bulk', requireProjectMember(db, ['admin', 'member']), (req, res, next) => {
    try {
      const input = bulkUpdateIssuesSchema.parse(req.body);
      const issues = bulkUpdateIssues(
        db,
        req.membership!.projectId,
        req.user!.id,
        input.issueKeys,
        input.updates
      );
      res.json({ issues });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', requireProjectMember(db, ['admin', 'member']), (req, res, next) => {
    try {
      const input = createIssueSchema.parse(req.body);
      const issue = createIssue(db, req.membership!.projectId, req.user!.id, input);
      res.status(201).json({ issue });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:issueKey', (req, res, next) => {
    try {
      const detail = getIssueDetailByKey(
        db,
        req.membership!.projectId,
        String(req.params.issueKey)
      );
      res.json(detail);
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:issueKey', requireProjectMember(db, ['admin', 'member']), (req, res, next) => {
    try {
      const patch = updateIssueSchema.parse(req.body);
      const issue = updateIssueByKey(
        db,
        req.membership!.projectId,
        String(req.params.issueKey),
        req.user!.id,
        patch
      );
      res.json({ issue });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:issueKey', requireProjectMember(db, ['admin', 'member']), (req, res, next) => {
    try {
      deleteIssueByKey(db, req.membership!.projectId, String(req.params.issueKey));
      res.json({ deleted: true });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/:issueKey/comments',
    requireProjectMember(db, ['admin', 'member']),
    (req, res, next) => {
      try {
        const input = createCommentSchema.parse(req.body);
        const comment = addIssueComment(
          db,
          req.membership!.projectId,
          String(req.params.issueKey),
          req.user!.id,
          input.body
        );
        res.status(201).json({ comment });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/:issueKey/dependencies',
    requireProjectMember(db, ['admin', 'member']),
    (req, res, next) => {
      try {
        const input = dependencySchema.parse(req.body);
        const link = addIssueDependency(
          db,
          req.membership!.projectId,
          String(req.params.issueKey),
          input.targetIssueKey,
          input.relation,
          req.user!.id
        );
        res.status(201).json({ dependency: link });
      } catch (err) {
        next(err);
      }
    }
  );

  router.delete(
    '/:issueKey/dependencies',
    requireProjectMember(db, ['admin', 'member']),
    (req, res, next) => {
      try {
        const raw =
          req.body && Object.keys(req.body).length > 0
            ? req.body
            : {
                targetIssueKey: req.query.targetIssueKey,
                relation: req.query.relation
              };
        const input = dependencySchema.parse(raw);
        removeIssueDependency(
          db,
          req.membership!.projectId,
          String(req.params.issueKey),
          input.targetIssueKey,
          input.relation,
          req.user!.id
        );
        res.json({ deleted: true });
      } catch (err) {
        next(err);
      }
    }
  );

  router.delete(
    '/:issueKey/dependencies/:targetIssueKey',
    requireProjectMember(db, ['admin', 'member']),
    (req, res, next) => {
      try {
        const relation = req.query.relation === 'blocked_by' ? 'blocked_by' : 'blocks';
        if (!req.params.targetIssueKey) {
          throw new HttpError(400, 'targetIssueKey is required');
        }
        removeIssueDependency(
          db,
          req.membership!.projectId,
          String(req.params.issueKey),
          String(req.params.targetIssueKey),
          relation,
          req.user!.id
        );
        res.json({ deleted: true });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
