import { Router } from 'express';
import type { DbClient } from '../db/connection.js';
import { HttpError, requireAuth, requireProjectMember } from '../middleware/auth.js';
import {
  assignIssueToSprint,
  createSprint,
  listSprints,
  updateSprint
} from '../services/sprintService.js';
import {
  assignSprintIssueSchema,
  createSprintSchema,
  updateSprintSchema
} from '../validators/schemas.js';

export function createSprintsRouter(db: DbClient): Router {
  const router = Router({ mergeParams: true });
  router.use(requireAuth(db), requireProjectMember(db));

  router.get('/', (req, res, next) => {
    try {
      const sprints = listSprints(db, req.membership!.projectId);
      res.json({ sprints });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', requireProjectMember(db, ['admin', 'member']), (req, res, next) => {
    try {
      const input = createSprintSchema.parse(req.body);
      const sprint = createSprint(db, req.membership!.projectId, input);
      res.status(201).json({ sprint });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:sprintId', requireProjectMember(db, ['admin', 'member']), (req, res, next) => {
    try {
      const sprintId = Number(req.params.sprintId);
      if (!Number.isInteger(sprintId) || sprintId <= 0) {
        throw new HttpError(400, 'Invalid sprint id', { sprintId: req.params.sprintId });
      }
      const patch = updateSprintSchema.parse(req.body);
      const sprint = updateSprint(db, req.membership!.projectId, sprintId, patch);
      res.json({ sprint });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/:sprintId/issues',
    requireProjectMember(db, ['admin', 'member']),
    (req, res, next) => {
      try {
        const rawSprint = req.params.sprintId;
        const sprintId = rawSprint === 'backlog' ? null : Number(rawSprint);
        if (rawSprint !== 'backlog' && (!Number.isInteger(sprintId) || (sprintId as number) <= 0)) {
          throw new HttpError(400, 'Invalid sprint id', { sprintId: rawSprint });
        }
        const { issueKey } = assignSprintIssueSchema.parse(req.body);
        const issue = assignIssueToSprint(
          db,
          req.membership!.projectId,
          sprintId,
          issueKey,
          req.user!.id
        );
        res.json({ issue });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
