import { z } from 'zod';

export const issueTypeSchema = z.enum(['bug', 'feature', 'task', 'epic']);
export const issueStatusSchema = z.enum(['backlog', 'todo', 'in_progress', 'in_review', 'done']);
export const issuePrioritySchema = z.enum(['low', 'medium', 'high', 'urgent']);
export const projectRoleSchema = z.enum(['admin', 'member', 'viewer']);
export const sprintStatusSchema = z.enum(['planned', 'active', 'completed']);

export const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(6).max(128)
});

export const loginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1)
});

export const createProjectSchema = z.object({
  projectKey: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2,8}$/, 'projectKey must be 2 to 8 uppercase letters'),
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500).optional().default('')
});

export const addMemberSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  role: projectRoleSchema.default('member')
});

export const createLabelSchema = z.object({
  name: z.string().trim().min(1).max(40),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, 'color must be a 6-digit hex code like #3B82F6')
});

export const dateStringSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD format');

export const createSprintSchema = z.object({
  name: z.string().trim().min(2).max(100),
  goal: z.string().trim().max(400).optional().default(''),
  startDate: dateStringSchema,
  endDate: dateStringSchema,
  status: sprintStatusSchema.optional().default('planned')
});

export const updateSprintSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  goal: z.string().trim().max(400).optional(),
  startDate: dateStringSchema.optional(),
  endDate: dateStringSchema.optional(),
  status: sprintStatusSchema.optional()
});

export const assignSprintIssueSchema = z.object({
  issueKey: z.string().trim().min(2).max(30)
});

export const completeSprintSchema = z
  .object({
    rolloverTarget: z.enum(['backlog', 'sprint']),
    targetSprintId: z.number().int().positive().nullable().optional()
  })
  .refine(
    (data) => data.rolloverTarget === 'backlog' || Boolean(data.targetSprintId),
    {
      message: 'targetSprintId is required when rolloverTarget is sprint',
      path: ['targetSprintId']
    }
  );

export const createIssueSchema = z.object({
  title: z.string().trim().min(2).max(200),
  description: z.string().max(5000).optional().default(''),
  issueType: issueTypeSchema.optional().default('task'),
  status: issueStatusSchema.optional().default('backlog'),
  priority: issuePrioritySchema.optional().default('medium'),
  storyPoints: z.number().int().min(0).max(100).nullable().optional().default(null),
  sprintId: z.number().int().positive().nullable().optional().default(null),
  assigneeId: z.number().int().positive().nullable().optional().default(null),
  parentIssueId: z.number().int().positive().nullable().optional().default(null),
  labelIds: z.array(z.number().int().positive()).optional().default([])
});

export const updateIssueSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().max(5000).optional(),
  issueType: issueTypeSchema.optional(),
  status: issueStatusSchema.optional(),
  priority: issuePrioritySchema.optional(),
  storyPoints: z.number().int().min(0).max(100).nullable().optional(),
  sprintId: z.number().int().positive().nullable().optional(),
  assigneeId: z.number().int().positive().nullable().optional(),
  parentIssueId: z.number().int().positive().nullable().optional(),
  positionOrder: z.number().int().min(0).optional(),
  labelIds: z.array(z.number().int().positive()).optional()
});

export const dependencySchema = z.object({
  targetIssueKey: z.string().trim().min(2).max(30),
  relation: z.enum(['blocks', 'blocked_by']).optional().default('blocks')
});

export const workflowConfigSchema = z.object({
  transitions: z
    .array(
      z.object({
        fromStatus: issueStatusSchema,
        toStatus: issueStatusSchema
      })
    )
    .optional(),
  wipLimits: z
    .array(
      z.object({
        status: issueStatusSchema,
        maxItems: z.number().int().min(1).max(200)
      })
    )
    .optional()
});

export const issueQuerySchema = z.object({
  sprintId: z
    .union([z.literal('backlog'), z.coerce.number().int().positive()])
    .optional(),
  status: issueStatusSchema.optional(),
  priority: issuePrioritySchema.optional(),
  issueType: issueTypeSchema.optional(),
  assigneeId: z
    .union([z.literal('unassigned'), z.coerce.number().int().positive()])
    .optional(),
  labelId: z.coerce.number().int().positive().optional(),
  q: z.string().trim().max(200).optional(),
  query: z.string().trim().max(400).optional()
});

export const bulkUpdateIssuesSchema = z.object({
  issueKeys: z.array(z.string().trim().min(2).max(30)).min(1).max(100),
  updates: z.object({
    status: issueStatusSchema.optional(),
    priority: issuePrioritySchema.optional(),
    sprintId: z.number().int().positive().nullable().optional(),
    assigneeId: z.number().int().positive().nullable().optional(),
    addLabelIds: z.array(z.number().int().positive()).optional(),
    removeLabelIds: z.array(z.number().int().positive()).optional()
  })
});

export const importProjectSchema = z.object({
  format: z.enum(['json', 'csv']),
  payload: z.string().min(1),
  dryRun: z.boolean().optional().default(false)
});

export const createSavedViewSchema = z.object({
  name: z.string().trim().min(1).max(60),
  queryString: z.string().max(400).optional().default(''),
  filters: z.record(z.unknown()).optional().default({})
});

export const updateMemberRoleSchema = z.object({
  role: projectRoleSchema
});

export const createCommentSchema = z.object({
  body: z.string().trim().min(1).max(3000)
});
