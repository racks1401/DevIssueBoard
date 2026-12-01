export type ProjectRole = 'admin' | 'member' | 'viewer';
export type IssueType = 'bug' | 'feature' | 'task' | 'epic';
export type IssueStatus = 'backlog' | 'todo' | 'in_progress' | 'in_review' | 'done';
export type IssuePriority = 'low' | 'medium' | 'high' | 'urgent';
export type SprintStatus = 'planned' | 'active' | 'completed';

export interface User {
  id: number;
  name: string;
  email: string;
}

export interface ProjectSummary {
  id: number;
  projectKey: string;
  name: string;
  description: string;
  nextIssueSeq: number;
  createdBy: number;
  createdAt: string;
  role: ProjectRole;
  issueCount?: number;
  memberCount?: number;
}

export interface ProjectMember {
  id: number;
  name: string;
  email: string;
  role: ProjectRole;
  joinedAt?: string;
}

export interface Label {
  id: number;
  projectId: number;
  name: string;
  color: string;
}

export interface Sprint {
  id: number;
  projectId: number;
  name: string;
  goal: string;
  startDate: string;
  endDate: string;
  status: SprintStatus;
  createdAt: string;
  issueCount: number;
  completedIssueCount: number;
  totalPoints: number;
  completedPoints: number;
}

export interface DependencyRef {
  id: number;
  issueKey: string;
  title: string;
  status: IssueStatus;
}

export interface EpicRollup {
  subtaskCount: number;
  completedSubtaskCount: number;
  completionPercent: number;
  rolledUpPoints: number;
}

export interface Issue {
  id: number;
  projectId: number;
  issueKey: string;
  title: string;
  description: string;
  issueType: IssueType;
  status: IssueStatus;
  priority: IssuePriority;
  storyPoints: number | null;
  sprintId: number | null;
  sprintName: string | null;
  assigneeId: number | null;
  assigneeName: string | null;
  reporterId: number;
  reporterName: string;
  parentIssueId: number | null;
  parentIssueKey: string | null;
  positionOrder: number;
  createdAt: string;
  updatedAt: string;
  labels: Label[];
  blocks: DependencyRef[];
  blockedBy: DependencyRef[];
  rollup: EpicRollup;
}

export interface IssueComment {
  id: number;
  issueId: number;
  authorId: number;
  authorName: string;
  authorEmail: string;
  body: string;
  createdAt: string;
}

export interface ActivityLog {
  id: number;
  issueId: number;
  actorId: number;
  actorName: string;
  fieldName: string;
  oldValue: string | null;
  newValue: string | null;
  createdAt: string;
}

export interface IssueDetail {
  issue: Issue;
  comments: IssueComment[];
  activity: ActivityLog[];
  subtasks: Issue[];
}

export interface WorkflowRule {
  fromStatus: IssueStatus;
  toStatus: IssueStatus;
}

export interface WipLimit {
  status: IssueStatus;
  maxItems: number;
}

export interface ProjectWorkflowConfig {
  hasCustomTransitions: boolean;
  transitions: WorkflowRule[];
  wipLimits: WipLimit[];
}

export interface DailyBurndownPoint {
  date: string;
  totalScopePoints: number;
  completedPoints: number;
  remainingPoints: number;
  idealRemainingPoints: number;
}

export interface SprintBurndownReport {
  sprint: {
    id: number;
    name: string;
    startDate: string;
    endDate: string;
    status: SprintStatus;
  };
  days: DailyBurndownPoint[];
}

export interface VelocitySprintEntry {
  sprintId: number;
  sprintName: string;
  startDate: string;
  endDate: string;
  completedIssues: number;
  incompleteIssues: number;
  completedPoints: number;
  incompletePoints: number;
  rolloverTarget: string;
  completedAt: string;
}

export interface ProjectAnalyticsReport {
  rollingVelocity3: number;
  completedSprintCount: number;
  sprints: VelocitySprintEntry[];
}

export interface SavedView {
  id: number;
  name: string;
  queryString: string;
  filters: Record<string, unknown>;
}

export interface ImportReport {
  dryRun: boolean;
  valid: boolean;
  issuesToCreate: number;
  labelsToCreate: string[];
  dependenciesToCreate: number;
  errors: string[];
  createdKeys: string[];
}

export const ISSUE_STATUSES: Array<{ key: IssueStatus; label: string }> = [
  { key: 'backlog', label: 'Backlog' },
  { key: 'todo', label: 'Todo' },
  { key: 'in_progress', label: 'In Progress' },
  { key: 'in_review', label: 'In Review' },
  { key: 'done', label: 'Done' }
];
