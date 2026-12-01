import { ISSUE_STATUSES, type Issue, type IssueStatus } from '../api/types';

interface IssueCardProps {
  issue: Issue;
  canEdit: boolean;
  onOpen: (issueKey: string) => void;
  onStatusChange: (issueKey: string, nextStatus: IssueStatus) => void;
}

export function IssueCard({ issue, canEdit, onOpen, onStatusChange }: IssueCardProps) {
  return (
    <article className="issue-card" data-testid={`issue-card-${issue.issueKey}`}>
      <div className="issue-card-top">
        <span className="issue-key">{issue.issueKey}</span>
        <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
          <span className={`badge badge-${issue.issueType}`}>{issue.issueType}</span>
          <span className={`badge priority-${issue.priority}`}>{issue.priority}</span>
        </div>
      </div>

      <div className="issue-title" onClick={() => onOpen(issue.issueKey)}>
        {issue.title}
      </div>

      {issue.labels.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {issue.labels.map((label) => (
            <span
              key={label.id}
              className="label-chip"
              style={{ backgroundColor: `${label.color}1A`, color: label.color }}
            >
              {label.name}
            </span>
          ))}
        </div>
      )}

      <div className="issue-card-footer">
        <span>{issue.assigneeName ?? 'Unassigned'}</span>
        <span>{issue.storyPoints !== null ? `${issue.storyPoints} pts` : '—'}</span>
      </div>

      {canEdit && (
        <select
          aria-label={`Status for ${issue.issueKey}`}
          className="select"
          style={{ padding: '4px 6px', fontSize: 12 }}
          value={issue.status}
          onChange={(e) => onStatusChange(issue.issueKey, e.target.value as IssueStatus)}
        >
          {ISSUE_STATUSES.map((col) => (
            <option key={col.key} value={col.key}>
              {col.label}
            </option>
          ))}
        </select>
      )}
    </article>
  );
}
