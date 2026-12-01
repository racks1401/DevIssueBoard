import type {
  Issue,
  IssueComment,
  IssueDetail,
  IssuePriority,
  IssueStatus,
  IssueType,
  Label,
  ProjectMember,
  ProjectRole,
  ProjectSummary,
  Sprint,
  SprintStatus,
  User
} from './types';

const TOKEN_STORAGE_KEY = 'devissueboard_token';

export class ApiError extends Error {
  status: number;
  details: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details ?? null;
  }
}

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(path, { ...options, headers });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};

  if (!res.ok) {
    throw new ApiError(res.status, data.error ?? 'Request failed', data.details);
  }
  return data as T;
}

export const api = {
  register(payload: { name: string; email: string; password: string }) {
    return request<{ token: string; user: User }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },
  login(payload: { email: string; password: string }) {
    return request<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },
  me() {
    return request<{ user: User }>('/api/auth/me');
  },
  listProjects() {
    return request<{ projects: ProjectSummary[] }>('/api/projects');
  },
  createProject(payload: { projectKey: string; name: string; description?: string }) {
    return request<{ project: ProjectSummary }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },
  getProject(projectId: number) {
    return request<{ project: ProjectSummary; members: ProjectMember[]; labels: Label[] }>(
      `/api/projects/${projectId}`
    );
  },
  addMember(projectId: number, payload: { email: string; role: ProjectRole }) {
    return request<{ member: ProjectMember }>(`/api/projects/${projectId}/members`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },
  createLabel(projectId: number, payload: { name: string; color: string }) {
    return request<{ label: Label }>(`/api/projects/${projectId}/labels`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },
  listSprints(projectId: number) {
    return request<{ sprints: Sprint[] }>(`/api/projects/${projectId}/sprints`);
  },
  createSprint(
    projectId: number,
    payload: {
      name: string;
      goal?: string;
      startDate: string;
      endDate: string;
      status?: SprintStatus;
    }
  ) {
    return request<{ sprint: Sprint }>(`/api/projects/${projectId}/sprints`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },
  updateSprint(
    projectId: number,
    sprintId: number,
    payload: Partial<{
      name: string;
      goal: string;
      startDate: string;
      endDate: string;
      status: SprintStatus;
    }>
  ) {
    return request<{ sprint: Sprint }>(`/api/projects/${projectId}/sprints/${sprintId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload)
    });
  },
  assignIssueToSprint(projectId: number, sprintId: number | 'backlog', issueKey: string) {
    return request<{ issue: Issue }>(`/api/projects/${projectId}/sprints/${sprintId}/issues`, {
      method: 'POST',
      body: JSON.stringify({ issueKey })
    });
  },
  listIssues(
    projectId: number,
    filters: {
      sprintId?: number | 'backlog';
      status?: IssueStatus;
      priority?: IssuePriority;
      issueType?: IssueType;
      assigneeId?: number | 'unassigned';
      labelId?: number;
      q?: string;
    } = {}
  ) {
    const params = new URLSearchParams();
    if (filters.sprintId !== undefined) params.set('sprintId', String(filters.sprintId));
    if (filters.status) params.set('status', filters.status);
    if (filters.priority) params.set('priority', filters.priority);
    if (filters.issueType) params.set('issueType', filters.issueType);
    if (filters.assigneeId !== undefined) params.set('assigneeId', String(filters.assigneeId));
    if (filters.labelId !== undefined) params.set('labelId', String(filters.labelId));
    if (filters.q) params.set('q', filters.q);
    const qs = params.toString();
    return request<{ issues: Issue[] }>(
      `/api/projects/${projectId}/issues${qs ? `?${qs}` : ''}`
    );
  },
  createIssue(
    projectId: number,
    payload: {
      title: string;
      description?: string;
      issueType?: IssueType;
      status?: IssueStatus;
      priority?: IssuePriority;
      storyPoints?: number | null;
      sprintId?: number | null;
      assigneeId?: number | null;
      labelIds?: number[];
    }
  ) {
    return request<{ issue: Issue }>(`/api/projects/${projectId}/issues`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },
  getIssue(projectId: number, issueKey: string) {
    return request<IssueDetail>(`/api/projects/${projectId}/issues/${issueKey}`);
  },
  updateIssue(
    projectId: number,
    issueKey: string,
    payload: Partial<{
      title: string;
      description: string;
      issueType: IssueType;
      status: IssueStatus;
      priority: IssuePriority;
      storyPoints: number | null;
      sprintId: number | null;
      assigneeId: number | null;
      labelIds: number[];
    }>
  ) {
    return request<{ issue: Issue }>(`/api/projects/${projectId}/issues/${issueKey}`, {
      method: 'PATCH',
      body: JSON.stringify(payload)
    });
  },
  deleteIssue(projectId: number, issueKey: string) {
    return request<{ deleted: boolean }>(`/api/projects/${projectId}/issues/${issueKey}`, {
      method: 'DELETE'
    });
  },
  addComment(projectId: number, issueKey: string, body: string) {
    return request<{ comment: IssueComment }>(
      `/api/projects/${projectId}/issues/${issueKey}/comments`,
      {
        method: 'POST',
        body: JSON.stringify({ body })
      }
    );
  }
};
