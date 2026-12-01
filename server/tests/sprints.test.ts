import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createDatabase, type DbClient } from '../src/db/connection.js';

describe('Sprints and Backlog Assignment API', () => {
  let dbPath: string;
  let db: DbClient;
  let app: ReturnType<typeof createApp>;
  let token = '';
  let projectId = 0;

  beforeAll(async () => {
    dbPath = path.join(os.tmpdir(), `devissueboard-sprints-${crypto.randomUUID()}.db`);
    db = createDatabase(dbPath);
    app = createApp(db);

    const reg = await request(app).post('/api/auth/register').send({
      name: 'Lead User',
      email: 'lead@sprint.dev',
      password: 'password123'
    });
    token = reg.body.token;

    const proj = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${token}`)
      .send({
        projectKey: 'CORE',
        name: 'Core Platform'
      });
    projectId = proj.body.project.id;
  });

  afterAll(() => {
    db.close();
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${dbPath}${suffix}`)) {
        fs.unlinkSync(`${dbPath}${suffix}`);
      }
    }
  });

  it('validates sprint dates and enforces single active sprint per project', async () => {
    const badDates = await request(app)
      .post(`/api/projects/${projectId}/sprints`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Invalid Sprint',
        startDate: '2026-12-10',
        endDate: '2026-12-01'
      });
    expect(badDates.status).toBe(400);

    const s1 = await request(app)
      .post(`/api/projects/${projectId}/sprints`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Sprint 1',
        goal: 'First active sprint',
        startDate: '2026-12-01',
        endDate: '2026-12-14',
        status: 'active'
      });
    expect(s1.status).toBe(201);
    expect(s1.body.sprint.status).toBe('active');

    const s2 = await request(app)
      .post(`/api/projects/${projectId}/sprints`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Sprint 2',
        startDate: '2026-12-15',
        endDate: '2026-12-28',
        status: 'active'
      });
    expect(s2.status).toBe(409);

    const planned = await request(app)
      .post(`/api/projects/${projectId}/sprints`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Sprint 2',
        startDate: '2026-12-15',
        endDate: '2026-12-28',
        status: 'planned'
      });
    expect(planned.status).toBe(201);
  });

  it('assigns backlog issues to sprints and moves them back to backlog', async () => {
    const sprintsRes = await request(app)
      .get(`/api/projects/${projectId}/sprints`)
      .set('Authorization', `Bearer ${token}`);
    const activeSprint = sprintsRes.body.sprints.find(
      (s: { status: string }) => s.status === 'active'
    );

    const issueRes = await request(app)
      .post(`/api/projects/${projectId}/issues`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Move me into sprint',
        storyPoints: 5
      });
    expect(issueRes.status).toBe(201);
    expect(issueRes.body.issue.issueKey).toBe('CORE-1');
    expect(issueRes.body.issue.sprintId).toBeNull();

    const assignRes = await request(app)
      .post(`/api/projects/${projectId}/sprints/${activeSprint.id}/issues`)
      .set('Authorization', `Bearer ${token}`)
      .send({ issueKey: 'CORE-1' });
    expect(assignRes.status).toBe(200);
    expect(assignRes.body.issue.sprintId).toBe(activeSprint.id);

    const sprintIssues = await request(app)
      .get(`/api/projects/${projectId}/issues?sprintId=${activeSprint.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(sprintIssues.body.issues).toHaveLength(1);

    const toBacklog = await request(app)
      .post(`/api/projects/${projectId}/sprints/backlog/issues`)
      .set('Authorization', `Bearer ${token}`)
      .send({ issueKey: 'CORE-1' });
    expect(toBacklog.status).toBe(200);
    expect(toBacklog.body.issue.sprintId).toBeNull();
  });
});
