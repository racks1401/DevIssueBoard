import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createDatabase, type DbClient } from '../src/db/connection.js';

describe('V2 Governance, Analytics, Search, Bulk Ops, Epics, Import/Export & Views', () => {
  let dbPath: string;
  let db: DbClient;
  let app: ReturnType<typeof createApp>;

  let adminToken = '';
  let memberToken = '';
  let viewerToken = '';
  let adminId = 0;
  let memberId = 0;
  let projectId = 0;
  let secondProjectId = 0;

  beforeAll(async () => {
    dbPath = path.join(os.tmpdir(), `devissueboard-v2-${crypto.randomUUID()}.db`);
    db = createDatabase(dbPath);
    app = createApp(db);

    const a = await request(app).post('/api/auth/register').send({
      name: 'Admin Lead',
      email: 'admin@v2.dev',
      password: 'password123'
    });
    adminToken = a.body.token;
    adminId = a.body.user.id;

    const m = await request(app).post('/api/auth/register').send({
      name: 'Dev Member',
      email: 'member@v2.dev',
      password: 'password123'
    });
    memberToken = m.body.token;
    memberId = m.body.user.id;

    const v = await request(app).post('/api/auth/register').send({
      name: 'Read Viewer',
      email: 'viewer@v2.dev',
      password: 'password123'
    });
    viewerToken = v.body.token;

    const p1 = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ projectKey: 'GOV', name: 'Governance Project' });
    projectId = p1.body.project.id;

    const p2 = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ projectKey: 'OTHER', name: 'Other Project' });
    secondProjectId = p2.body.project.id;

    await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ email: 'member@v2.dev', role: 'member' });

    await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ email: 'viewer@v2.dev', role: 'viewer' });
  });

  afterAll(() => {
    db.close();
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${dbPath}${suffix}`)) {
        fs.unlinkSync(`${dbPath}${suffix}`);
      }
    }
  });

  it('rejects self, 2-node, and 3-node dependency cycles plus cross-project links and blocks done transitions', async () => {
    const i1 = await request(app)
      .post(`/api/projects/${projectId}/issues`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Node A', status: 'todo', storyPoints: 3 });
    const i2 = await request(app)
      .post(`/api/projects/${projectId}/issues`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Node B', status: 'todo', storyPoints: 3 });
    const i3 = await request(app)
      .post(`/api/projects/${projectId}/issues`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Node C', status: 'todo', storyPoints: 3 });
    const other = await request(app)
      .post(`/api/projects/${secondProjectId}/issues`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Cross Project Issue', status: 'todo' });

    const kA = i1.body.issue.issueKey;
    const kB = i2.body.issue.issueKey;
    const kC = i3.body.issue.issueKey;
    const kOther = other.body.issue.issueKey;

    const selfLink = await request(app)
      .post(`/api/projects/${projectId}/issues/${kA}/dependencies`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ targetIssueKey: kA, relation: 'blocks' });
    expect(selfLink.status).toBe(409);

    const crossProj = await request(app)
      .post(`/api/projects/${projectId}/issues/${kA}/dependencies`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ targetIssueKey: kOther, relation: 'blocks' });
    expect(crossProj.status).toBe(404);

    // A -> B and B -> C
    expect(
      (
        await request(app)
          .post(`/api/projects/${projectId}/issues/${kA}/dependencies`)
          .set('Authorization', `Bearer ${memberToken}`)
          .send({ targetIssueKey: kB, relation: 'blocks' })
      ).status
    ).toBe(201);

    expect(
      (
        await request(app)
          .post(`/api/projects/${projectId}/issues/${kB}/dependencies`)
          .set('Authorization', `Bearer ${memberToken}`)
          .send({ targetIssueKey: kC, relation: 'blocks' })
      ).status
    ).toBe(201);

    // Direct 2-node cycle B -> A
    const cycle2 = await request(app)
      .post(`/api/projects/${projectId}/issues/${kB}/dependencies`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ targetIssueKey: kA, relation: 'blocks' });
    expect(cycle2.status).toBe(409);
    expect(cycle2.body.details.reason).toBe('DEPENDENCY_CYCLE');

    // Transitive 3-node cycle C -> A
    const cycle3 = await request(app)
      .post(`/api/projects/${projectId}/issues/${kC}/dependencies`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ targetIssueKey: kA, relation: 'blocks' });
    expect(cycle3.status).toBe(409);
    expect(cycle3.body.details.reason).toBe('DEPENDENCY_CYCLE');

    // Completing B fails while A is not done
    const blockedDone = await request(app)
      .patch(`/api/projects/${projectId}/issues/${kB}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ status: 'done' });
    expect(blockedDone.status).toBe(409);
    expect(blockedDone.body.details.reason).toBe('OPEN_BLOCKERS');

    // Mark A done, then B can transition to done
    const completeA = await request(app)
      .patch(`/api/projects/${projectId}/issues/${kA}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ status: 'done' });
    expect(completeA.status).toBe(200);

    const completeB = await request(app)
      .patch(`/api/projects/${projectId}/issues/${kB}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ status: 'done' });
    expect(completeB.status).toBe(200);
  });

  it('enforces admin-only workflow transition matrix and column WIP limits', async () => {
    const nonAdminWf = await request(app)
      .put(`/api/projects/${projectId}/workflow`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ wipLimits: [{ status: 'in_progress', maxItems: 1 }] });
    expect(nonAdminWf.status).toBe(403);

    const setPolicy = await request(app)
      .put(`/api/projects/${projectId}/workflow`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        transitions: [
          { fromStatus: 'backlog', toStatus: 'todo' },
          { fromStatus: 'todo', toStatus: 'in_progress' },
          { fromStatus: 'in_progress', toStatus: 'in_review' },
          { fromStatus: 'in_review', toStatus: 'done' }
        ],
        wipLimits: [{ status: 'in_progress', maxItems: 1 }]
      });
    expect(setPolicy.status).toBe(200);

    const i1 = await request(app)
      .post(`/api/projects/${projectId}/issues`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'WIP First', status: 'todo' });
    const i2 = await request(app)
      .post(`/api/projects/${projectId}/issues`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'WIP Second', status: 'todo' });

    // Invalid direct jump todo -> done
    const badJump = await request(app)
      .patch(`/api/projects/${projectId}/issues/${i1.body.issue.issueKey}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ status: 'done' });
    expect(badJump.status).toBe(409);
    expect(badJump.body.details.reason).toBe('INVALID_TRANSITION');

    // Valid move todo -> in_progress (fills WIP=1)
    const move1 = await request(app)
      .patch(`/api/projects/${projectId}/issues/${i1.body.issue.issueKey}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ status: 'in_progress' });
    expect(move1.status).toBe(200);

    // Updating title while staying in same column must succeed even at WIP cap
    const sameCol = await request(app)
      .patch(`/api/projects/${projectId}/issues/${i1.body.issue.issueKey}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ title: 'WIP First Updated', status: 'in_progress' });
    expect(sameCol.status).toBe(200);

    // Moving second issue into full in_progress column fails with 409 without partial DB writes
    const wipFail = await request(app)
      .patch(`/api/projects/${projectId}/issues/${i2.body.issue.issueKey}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ status: 'in_progress', title: 'Should Rollback Title' });
    expect(wipFail.status).toBe(409);
    expect(wipFail.body.details.reason).toBe('WIP_LIMIT_EXCEEDED');

    const checkUnchanged = await request(app)
      .get(`/api/projects/${projectId}/issues/${i2.body.issue.issueKey}`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(checkUnchanged.body.issue.status).toBe('todo');
    expect(checkUnchanged.body.issue.title).toBe('WIP Second');

    // Clear transition rules so subsequent tests can move freely, keep WIP cap 2
    await request(app)
      .put(`/api/projects/${projectId}/workflow`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ transitions: [], wipLimits: [{ status: 'in_progress', maxItems: 2 }] });
  });

  it('completes active sprint atomically, rolls over unfinished issues, and computes burndown & rolling velocity', async () => {
    const s1 = await request(app)
      .post(`/api/projects/${projectId}/sprints`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Sprint Alpha',
        startDate: '2026-11-01',
        endDate: '2026-11-03',
        status: 'active'
      });
    expect(s1.status).toBe(201);
    const s1Id = s1.body.sprint.id;

    const s2 = await request(app)
      .post(`/api/projects/${projectId}/sprints`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Sprint Beta',
        startDate: '2026-11-04',
        endDate: '2026-11-06',
        status: 'planned'
      });
    expect(s2.status).toBe(201);
    const s2Id = s2.body.sprint.id;

    const doneIssue = await request(app)
      .post(`/api/projects/${projectId}/issues`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Sprint Done Task', status: 'todo', storyPoints: 5, sprintId: s1Id });
    const openIssue = await request(app)
      .post(`/api/projects/${projectId}/issues`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Sprint Open Task', status: 'todo', storyPoints: 8, sprintId: s1Id });

    // Backdate creation & simulate mid-sprint point edit + day-2 completion in SQLite for deterministic burndown check
    db.prepare("UPDATE issues SET created_at = '2026-11-01 09:00:00' WHERE id IN (?, ?)").run(
      doneIssue.body.issue.id,
      openIssue.body.issue.id
    );
    db.prepare("UPDATE activity_logs SET created_at = '2026-11-01 09:00:00' WHERE issue_id IN (?, ?)").run(
      doneIssue.body.issue.id,
      openIssue.body.issue.id
    );

    await request(app)
      .patch(`/api/projects/${projectId}/issues/${doneIssue.body.issue.issueKey}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'done' });
    db.prepare(
      "UPDATE activity_logs SET created_at = '2026-11-02 14:00:00' WHERE issue_id = ? AND field_name = 'status'"
    ).run(doneIssue.body.issue.id);

    const burndownRes = await request(app)
      .get(`/api/projects/${projectId}/sprints/${s1Id}/analytics`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(burndownRes.status).toBe(200);
    expect(burndownRes.body.days).toHaveLength(3);
    expect(burndownRes.body.days[0].remainingPoints).toBe(13);
    expect(burndownRes.body.days[1].remainingPoints).toBe(8);
    expect(burndownRes.body.days[2].remainingPoints).toBe(8);

    const completeRes = await request(app)
      .post(`/api/projects/${projectId}/sprints/${s1Id}/complete`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ rolloverTarget: 'sprint', targetSprintId: s2Id });
    expect(completeRes.status).toBe(200);
    expect(completeRes.body.snapshot.completedIssues).toBe(1);
    expect(completeRes.body.snapshot.completedPoints).toBe(5);
    expect(completeRes.body.snapshot.incompleteIssues).toBe(1);
    expect(completeRes.body.snapshot.incompletePoints).toBe(8);
    expect(completeRes.body.rolledOverIssueKeys).toEqual([openIssue.body.issue.issueKey]);

    const openIssueCheck = await request(app)
      .get(`/api/projects/${projectId}/issues/${openIssue.body.issue.issueKey}`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(openIssueCheck.body.issue.sprintId).toBe(s2Id);

    const doneIssueCheck = await request(app)
      .get(`/api/projects/${projectId}/issues/${doneIssue.body.issue.issueKey}`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(doneIssueCheck.body.issue.sprintId).toBe(s1Id);

    const velocityRes = await request(app)
      .get(`/api/projects/${projectId}/analytics`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(velocityRes.status).toBe(200);
    expect(velocityRes.body.rollingVelocity3).toBe(5);
    expect(velocityRes.body.completedSprintCount).toBe(1);
  });

  it('supports structured search parser, atomic bulk updates, epics, import/export, and saved views', async () => {
    const epicRes = await request(app)
      .post(`/api/projects/${projectId}/issues`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Authentication Epic',
        issueType: 'epic',
        status: 'todo',
        priority: 'high'
      });
    expect(epicRes.status).toBe(201);
    const epicId = epicRes.body.issue.id;
    const epicKey = epicRes.body.issue.issueKey;

    const sub1 = await request(app)
      .post(`/api/projects/${projectId}/issues`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Fix auth timeout retry',
        issueType: 'bug',
        status: 'done',
        priority: 'high',
        storyPoints: 5,
        assigneeId: adminId,
        parentIssueId: epicId
      });
    const sub2 = await request(app)
      .post(`/api/projects/${projectId}/issues`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Add auth refresh token',
        issueType: 'task',
        status: 'todo',
        priority: 'medium',
        storyPoints: 3,
        assigneeId: memberId,
        parentIssueId: epicId
      });

    // Circular parent check
    const circularParent = await request(app)
      .patch(`/api/projects/${projectId}/issues/${epicKey}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ parentIssueId: sub1.body.issue.id });
    expect(circularParent.status).toBe(409);

    // Epic rollup check
    const epicDetail = await request(app)
      .get(`/api/projects/${projectId}/issues/${epicKey}`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(epicDetail.body.issue.rollup.subtaskCount).toBe(2);
    expect(epicDetail.body.issue.rollup.completedSubtaskCount).toBe(1);
    expect(epicDetail.body.issue.rollup.completionPercent).toBe(50);
    expect(epicDetail.body.issue.rollup.rolledUpPoints).toBe(8);

    // Structured search query
    const queryRes = await request(app)
      .get(
        `/api/projects/${projectId}/issues?query=${encodeURIComponent('status:done priority:high assignee:me "auth timeout"')}`
      )
      .set('Authorization', `Bearer ${adminToken}`);
    expect(queryRes.status).toBe(200);
    expect(queryRes.body.issues.map((i: { issueKey: string }) => i.issueKey)).toEqual([
      sub1.body.issue.issueKey
    ]);

    const badQueryRes = await request(app)
      .get(`/api/projects/${projectId}/issues?query=${encodeURIComponent('"unterminated')}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(badQueryRes.status).toBe(400);

    // Atomic bulk update: moving 3 issues into in_progress (WIP limit is 2) must roll back ALL 3
    const b1 = await request(app)
      .post(`/api/projects/${projectId}/issues`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Bulk 1', status: 'todo' });
    const b2 = await request(app)
      .post(`/api/projects/${projectId}/issues`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Bulk 2', status: 'todo' });
    const b3 = await request(app)
      .post(`/api/projects/${projectId}/issues`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Bulk 3', status: 'todo' });

    const bulkFail = await request(app)
      .post(`/api/projects/${projectId}/issues/bulk`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        issueKeys: [b1.body.issue.issueKey, b2.body.issue.issueKey, b3.body.issue.issueKey],
        updates: { status: 'in_progress' }
      });
    expect(bulkFail.status).toBe(409);

    const b1Check = await request(app)
      .get(`/api/projects/${projectId}/issues/${b1.body.issue.issueKey}`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(b1Check.body.issue.status).toBe('todo');

    // Valid bulk update for 1 issue
    const bulkOk = await request(app)
      .post(`/api/projects/${projectId}/issues/bulk`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        issueKeys: [sub2.body.issue.issueKey],
        updates: { priority: 'urgent' }
      });
    expect(bulkOk.status).toBe(200);
    expect(bulkOk.body.issues[0].priority).toBe('urgent');

    // Export JSON/CSV & dry-run + real import into second project
    const exportJson = await request(app)
      .get(`/api/projects/${projectId}/export?format=json`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(exportJson.status).toBe(200);
    expect(exportJson.body.issues.length).toBeGreaterThan(0);

    const importCsv = [
      'issueKey,title,description,issueType,status,priority,storyPoints,labels,blocks',
      ',Imported CSV Task,From export,task,todo,high,3,imported-tag,'
    ].join('\n');

    const dryRunRes = await request(app)
      .post(`/api/projects/${secondProjectId}/import`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ format: 'csv', payload: importCsv, dryRun: true });
    expect(dryRunRes.status).toBe(200);
    expect(dryRunRes.body.valid).toBe(true);
    expect(dryRunRes.body.issuesToCreate).toBe(1);

    const importRes = await request(app)
      .post(`/api/projects/${secondProjectId}/import`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ format: 'csv', payload: importCsv, dryRun: false });
    expect(importRes.status).toBe(201);
    expect(importRes.body.createdKeys).toHaveLength(1);

    // Duplicate key protection on import
    const dupImport = await request(app)
      .post(`/api/projects/${secondProjectId}/import`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        format: 'json',
        payload: JSON.stringify({
          issues: [{ issueKey: importRes.body.createdKeys[0], title: 'Dup test' }]
        }),
        dryRun: true
      });
    expect(dupImport.body.valid).toBe(false);
    expect(dupImport.body.errors[0]).toContain('duplicate issueKey');

    // Saved Filter Views
    const createView = await request(app)
      .post(`/api/projects/${projectId}/views`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ name: 'High Bugs', queryString: 'type:bug priority:high', filters: {} });
    expect(createView.status).toBe(201);

    const listViews = await request(app)
      .get(`/api/projects/${projectId}/views`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(listViews.body.views).toHaveLength(1);

    const delView = await request(app)
      .delete(`/api/projects/${projectId}/views/${createView.body.view.id}`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(delView.status).toBe(200);
  });
});
