import { HttpError } from '../middleware/auth.js';

const VALID_STATUSES = new Set(['backlog', 'todo', 'in_progress', 'in_review', 'done']);
const VALID_PRIORITIES = new Set(['low', 'medium', 'high', 'urgent']);
const VALID_TYPES = new Set(['bug', 'feature', 'task', 'epic']);

interface Token {
  type: 'filter' | 'text';
  key?: string;
  value: string;
}

export function tokenizeSearchQuery(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = input.length;

  while (i < n) {
    while (i < n && /\s/.test(input[i])) i += 1;
    if (i >= n) break;

    if (input[i] === '"') {
      i += 1;
      let phrase = '';
      let closed = false;
      while (i < n) {
        if (input[i] === '"') {
          closed = true;
          i += 1;
          break;
        }
        phrase += input[i];
        i += 1;
      }
      if (!closed) {
        throw new HttpError(400, 'Query syntax error: unterminated quoted string', {
          reason: 'QUERY_SYNTAX_ERROR',
          position: i
        });
      }
      if (phrase.trim().length > 0) {
        tokens.push({ type: 'text', value: phrase.trim() });
      }
      continue;
    }

    let raw = '';
    while (i < n && !/\s/.test(input[i])) {
      if (input[i] === '"') {
        i += 1;
        let quoted = '';
        let closed = false;
        while (i < n) {
          if (input[i] === '"') {
            closed = true;
            i += 1;
            break;
          }
          quoted += input[i];
          i += 1;
        }
        if (!closed) {
          throw new HttpError(400, 'Query syntax error: unterminated quote inside filter value', {
            reason: 'QUERY_SYNTAX_ERROR',
            position: i
          });
        }
        raw += quoted;
      } else {
        raw += input[i];
        i += 1;
      }
    }

    const colonIdx = raw.indexOf(':');
    if (colonIdx > 0) {
      const key = raw.slice(0, colonIdx).toLowerCase();
      const value = raw.slice(colonIdx + 1);
      if (!value) {
        throw new HttpError(400, `Query syntax error: missing value after '${key}:'`, {
          reason: 'QUERY_SYNTAX_ERROR',
          token: raw
        });
      }
      tokens.push({ type: 'filter', key, value });
    } else if (colonIdx === 0) {
      throw new HttpError(400, `Query syntax error: missing filter name before ':' in '${raw}'`, {
        reason: 'QUERY_SYNTAX_ERROR',
        token: raw
      });
    } else {
      tokens.push({ type: 'text', value: raw });
    }
  }

  return tokens;
}

export function buildStructuredQuerySql(
  query: string,
  currentUserId: number
): { conditions: string[]; params: Array<string | number> } {
  const tokens = tokenizeSearchQuery(query);
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  for (const token of tokens) {
    if (token.type === 'text') {
      const like = `%${token.value}%`;
      conditions.push('(i.issue_key LIKE ? OR i.title LIKE ? OR i.description LIKE ?)');
      params.push(like, like, like);
      continue;
    }

    const key = token.key!;
    const rawVal = token.value;
    const parts = rawVal.split(',').map((v) => v.trim()).filter(Boolean);

    switch (key) {
      case 'status': {
        for (const p of parts) {
          if (!VALID_STATUSES.has(p)) {
            throw new HttpError(
              400,
              `Invalid status '${p}' in query. Expected one of: backlog, todo, in_progress, in_review, done`,
              { reason: 'QUERY_SYNTAX_ERROR', key, value: p }
            );
          }
        }
        const placeholders = parts.map(() => '?').join(', ');
        conditions.push(`i.status IN (${placeholders})`);
        params.push(...parts);
        break;
      }

      case 'priority': {
        for (const p of parts) {
          if (!VALID_PRIORITIES.has(p)) {
            throw new HttpError(
              400,
              `Invalid priority '${p}' in query. Expected one of: low, medium, high, urgent`,
              { reason: 'QUERY_SYNTAX_ERROR', key, value: p }
            );
          }
        }
        const placeholders = parts.map(() => '?').join(', ');
        conditions.push(`i.priority IN (${placeholders})`);
        params.push(...parts);
        break;
      }

      case 'type': {
        for (const p of parts) {
          if (!VALID_TYPES.has(p)) {
            throw new HttpError(
              400,
              `Invalid type '${p}' in query. Expected one of: bug, feature, task, epic`,
              { reason: 'QUERY_SYNTAX_ERROR', key, value: p }
            );
          }
        }
        const placeholders = parts.map(() => '?').join(', ');
        conditions.push(`i.issue_type IN (${placeholders})`);
        params.push(...parts);
        break;
      }

      case 'assignee': {
        const lower = rawVal.toLowerCase();
        if (lower === 'me') {
          conditions.push('i.assignee_id = ?');
          params.push(currentUserId);
        } else if (lower === 'unassigned' || lower === 'none') {
          conditions.push('i.assignee_id IS NULL');
        } else {
          const like = `%${rawVal}%`;
          conditions.push('(a.name LIKE ? OR a.email LIKE ?)');
          params.push(like, like);
        }
        break;
      }

      case 'label': {
        conditions.push(
          'EXISTS (SELECT 1 FROM issue_labels il JOIN labels l ON l.id = il.label_id WHERE il.issue_id = i.id AND LOWER(l.name) = LOWER(?))'
        );
        params.push(rawVal);
        break;
      }

      case 'sprint': {
        const lower = rawVal.toLowerCase();
        if (lower === 'backlog' || lower === 'none') {
          conditions.push('i.sprint_id IS NULL');
        } else if (lower === 'active') {
          conditions.push("s.status = 'active'");
        } else {
          conditions.push('LOWER(s.name) LIKE LOWER(?)');
          params.push(`%${rawVal}%`);
        }
        break;
      }

      case 'epic': {
        conditions.push('UPPER(p.issue_key) = UPPER(?)');
        params.push(rawVal);
        break;
      }

      case 'is': {
        const lower = rawVal.toLowerCase();
        if (lower === 'blocked') {
          conditions.push(
            "EXISTS (SELECT 1 FROM issue_dependencies d JOIN issues b ON b.id = d.blocker_issue_id WHERE d.blocked_issue_id = i.id AND b.status != 'done')"
          );
        } else if (lower === 'unblocked') {
          conditions.push(
            "NOT EXISTS (SELECT 1 FROM issue_dependencies d JOIN issues b ON b.id = d.blocker_issue_id WHERE d.blocked_issue_id = i.id AND b.status != 'done')"
          );
        } else {
          throw new HttpError(
            400,
            `Invalid 'is:' qualifier '${rawVal}'. Expected 'blocked' or 'unblocked'`,
            { reason: 'QUERY_SYNTAX_ERROR', key, value: rawVal }
          );
        }
        break;
      }

      default:
        throw new HttpError(
          400,
          `Unknown filter key '${key}:'. Supported filters: status, priority, type, assignee, label, sprint, epic, is`,
          { reason: 'QUERY_SYNTAX_ERROR', key }
        );
    }
  }

  return { conditions, params };
}
