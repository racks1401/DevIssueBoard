import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createDatabase, type DbClient } from '../src/db/connection.js';

describe('Issues, Auth, and Membership API', () => {
  let dbPath: string;
  let db: DbClient;
  let app: ReturnType<typeof createApp>;

  let aliceToken = '';
  let bobToken = '';
  let viewerToken = '';
  let outsiderToken = '';
  let bobId = 0;
  let projectId = 0;
  let labelId = 0;

  beforeAll(async () => {
    dbPath = path.join(os.tmpdir(), `devissueboard-issues-${crypto.randomUUID()}.db`);
    db = createDatabase(dbPath);
    app = createApp(db);

    const r1 = await request(app).post('/api/auth/register').send({
      name: 'Alice Admin',
      email: 'alice@test.dev',
      password: 'password123'
    });
    expect(r1.status).toBe(201);
    aliceToken = r1.body.token;

    const r2 = await request(app).post('/api/auth/register').send({
      name: 'Bob Member',
      email: 'bob@test.dev',
      password: 'password123'
    });
    expect(r2.status).toBe(201);
    bobToken = r2.body.token;
    bobId = r2.body.user.id;

    const r3 = await request(app).post('/api/auth/register').send({
      name: 'Vera Viewer',
      email: 'vera@test.dev',
      password: 'password123'
    });
    expect(r3.status).toBe(201);
    viewerToken = r3.body.token;

    const r4 = await request(app).post('/api/auth/register').send({
      name: 'Oscar Outsider',
      email: 'oscar@test.dev',
      password: 'password123'
    });
    expect(r4.status).toBe(201);
    outsiderToken = r4.body.token;

    const projRes = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({
        projectKey: 'ENG',
        name: 'Engineering Board',
        description: 'Main board'
      });
    expect(projRes.status).toBe(201);
    projectId = projRes.body.project.id;

    const addBob = await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ email: 'bob@test.dev', role: 'member' });
    expect(addBob.status).toBe(201);

    const addVera = await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ email: 'vera@test.dev', role: 'viewer' });
    expect(addVera.status).toBe(201);

    const lblRes = await request(app)
      .post(`/api/projects/${projectId}/labels`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ name: 'backend', color: '#2563EB' });
    expect(lblRes.status).toBe(201);
    labelId = lblRes.body.label.id;
  });

  afterAll(() => {
    db.close();
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${dbPath}${suffix}`)) {
        fs.unlinkSync(`${dbPath}${suffix}`);
      }
    }
  });

  it('rejects unauthenticated and non-member requests', async () => {
    const noAuth = await request(app).get(`/api/projects/${projectId}/issues`);
    expect(noAuth.status).toBe(401);

    const outsider = await request(app)
      .get(`/api/projects/${projectId}/issues`)
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect(outsider.status).toBe(403);
    expect(outsider.body.error).toBeTruthy();

    const viewerCreate = await request(app)
      .post(`/api/projects/${projectId}/issues`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ title: 'Should fail for viewer' });
    expect(viewerCreate.status).toBe(403);

    const memberAddMember = await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ email: 'oscar@test.dev', role: 'member' });
    expect(memberAddMember.status).toBe(403);
  });

  it('assigns sequential issue keys transactionally', async () => {
    const i1 = await request(app)
      .post(`/api/projects/${projectId}/issues`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({
        title: 'Build auth endpoint',
        issueType: 'feature',
        status: 'todo',
        priority: 'high',
        storyPoints: 5,
        assigneeId: bobId,
        labelIds: [labelId]
      });
    expect(i1.status).toBe(201);
    expect(i1.body.issue.issueKey).toBe('ENG-1');
    expect(i1.body.issue.labels).toHaveLength(1);

    const i2 = await request(app)
      .post(`/api/projects/${projectId}/issues`)
      .set('Authorization', `Bearer ${bobToken}`)
      .send({
        title: 'Fix login race condition',
        issueType: 'bug',
        status: 'in_progress',
        priority: 'urgent',
        storyPoints: 3
      });
    expect(i2.status).toBe(201);
    expect(i2.body.issue.issueKey).toBe('ENG-2');
  });

  it('filters issues by status, priority, assignee, label, and query text', async () => {
    const byPriority = await request(app)
      .get(`/api/projects/${projectId}/issues?priority=urgent`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(byPriority.status).toBe(200);
    expect(byPriority.body.issues.map((i: { issueKey: string }) => i.issueKey)).toEqual(['ENG-2']);

    const byLabelAndAssignee = await request(app)
      .get(`/api/projects/${projectId}/issues?labelId=${labelId}&assigneeId=${bobId}`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(byLabelAndAssignee.status).toBe(200);
    expect(byLabelAndAssignee.body.issues.map((i: { issueKey: string }) => i.issueKey)).toEqual([
      'ENG-1'
    ]);

    const bySearch = await request(app)
      .get(`/api/projects/${projectId}/issues?q=race`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(bySearch.status).toBe(200);
    expect(bySearch.body.issues).toHaveLength(1);
    expect(bySearch.body.issues[0].issueKey).toBe('ENG-2');
  });

  it('records activity logs and creates comments on issues', async () => {
    const patchRes = await request(app)
      .patch(`/api/projects/${projectId}/issues/ENG-1`)
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ status: 'in_review', storyPoints: 8 });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.issue.status).toBe('in_review');
    expect(patchRes.body.issue.storyPoints).toBe(8);

    const commentRes = await request(app)
      .post(`/api/projects/${projectId}/issues/ENG-1/comments`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ body: 'Ready for final verification' });
    expect(commentRes.status).toBe(201);
    expect(commentRes.body.comment.body).toBe('Ready for final verification');

    const detailRes = await request(app)
      .get(`/api/projects/${projectId}/issues/ENG-1`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.comments).toHaveLength(1);

    const changedFields = detailRes.body.activity.map(
      (a: { fieldName: string }) => a.fieldName
    );
    expect(changedFields).toContain('created');
    expect(changedFields).toContain('status');
    expect(changedFields).toContain('story_points');
  });

  it('returns consistent 400 error shape for invalid payloads', async () => {
    const badRes = await request(app)
      .post(`/api/projects/${projectId}/issues`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ title: '' });
    expect(badRes.status).toBe(400);
    expect(badRes.body).toHaveProperty('error');
    expect(badRes.body).toHaveProperty('details');
  });
});
