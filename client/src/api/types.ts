export type ProjectRole = 'admin' | 'member' | 'viewer';
export type IssueType = 'bug' | 'feature' | 'task';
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
  positionOrder: number;
  createdAt: string;
  updatedAt: string;
  labels: Label[];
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
}

export const ISSUE_STATUSES: Array<{ key: IssueStatus; label: string }> = [
  { key: 'backlog', label: 'Backlog' },
  { key: 'todo', label: 'Todo' },
  { key: 'in_progress', label: 'In Progress' },
  { key: 'in_review', label: 'In Review' },
  { key: 'done', label: 'Done' }
];
