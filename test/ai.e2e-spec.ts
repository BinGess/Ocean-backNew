import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request = require('supertest');
import { AppModule } from '../src/app.module';
import { CozeClient } from '../src/ai/coze.client';
import { methods } from '../src/ai/methods';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { PrismaService } from '../src/prisma/prisma.service';

// Requires real PostgreSQL for atomic rate counters and trend queries.
const url = process.env.AI_TEST_DATABASE_URL;
const integration = url ? describe : describe.skip;
integration('AI API (isolated PostgreSQL)', () => {
  let app: INestApplication;
  let db: PrismaService;
  let auth: string;
  const users: string[] = [];
  const coze = jest.fn(async (agent, _prompt, normalize) => {
    if (agent === 'NVC') return normalize({ feelings: [{ feeling: '平静', intensity: 4 }] });
    if (agent === 'DAILY_SUMMARY') return normalize({ mood_word: '平静', one_sentence: '休息', score: 8 });
    return normalize({ response: { insight: '深入分析' } });
  });
  const api = () => request(app.getHttpServer());
  const post = (path: string, body: object, header = auth) =>
    api()
      .post('/api/v1/' + path)
      .set('Authorization', header)
      .send(body);
  const record = (id: string) => ({
    id,
    type: 'journal',
    createdAt: '2026-05-07T08:01:00Z',
    updatedAt: '2026-05-07T08:01:00Z',
    transcription: '服务端记录',
    nvc: { feelings: [{ feeling: '平静', intensity: 4 }] },
    needs: ['休息'],
  });
  async function create(id: string) {
    await api().post('/records').set('Authorization', auth).send(record(id)).expect(201);
  }
  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test' || new URL(url!).hostname !== '127.0.0.1')
      throw Error('Use a local test database');
    db = new PrismaService({ datasourceUrl: url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(db)
      .overrideProvider(CozeClient)
      .useValue({ run: coze })
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    async function register() {
      const { body } = await api()
        .post('/auth/register')
        .send({ email: randomUUID() + '@example.com', password: 'StrongerPass123' })
        .expect(201);
      users.push(body.user.id);
      return 'Bearer ' + body.accessToken;
    }
    auth = await register();
  });
  afterAll(async () => {
    if (users.length) await db.user.deleteMany({ where: { id: { in: users } } });
    await app?.close();
  });

  it('scopes opaque guests to analysis, rate limits requests and rejects expired credentials', async () => {
    const { body } = await api().post('/api/v1/ai/guest-token').expect(200);
    const guest = 'Bearer ' + body.guestToken;
    const input = { transcription: '测试' };
    await post('ai/nvc', input, 'Bearer invalid').expect(401);
    await api().get('/sync/snapshot').set('Authorization', guest).expect(401);
    for (let i = 0; i < 3; i++) await post('ai/nvc', input, guest).expect(200);
    await post('ai/nvc', input, guest).expect(429);
    const { createHash } = await import('crypto');
    const digest = createHash('sha256').update(body.guestToken).digest('hex');
    await db.aiGuest.update({ where: { digest }, data: { expiresAt: new Date(0) } });
    await post('ai/nvc', input, guest).expect(401);
  });

  it('validates dates, payloads and routes the five method types', async () => {
    const entries = [
      { recordTime: '08:00', content: '早' },
      { recordTime: '18:00', content: '晚' },
    ];
    await post('ai/daily-summary', { date: '2026-02-30', records: entries }).expect(400);
    const { body } = await post('ai/daily-summary', { date: '2026-05-07', records: entries }).expect(200);
    expect(body).toMatchObject({ date: '2026-05-07', score: 8, record_count: 2 });
    await post('ai/nvc', { transcription: '  ' }).expect(400);
    await post('ai/deep-analysis', { transcription: '测试', methodType: 'other' }).expect(400);
    for (const [methodType, meta] of Object.entries(methods)) {
      const res = await post('ai/deep-analysis', { transcription: '测试', methodType }).expect(200);
      expect(res.body.type).toBe(methodType);
      expect(coze).toHaveBeenLastCalledWith(meta.agent, '测试', expect.any(Function));
    }
  });

  it('fills empty days for mood/need only and reads Flutter feeling intensity', async () => {
    await create('trend');
    const { body } = await api()
      .get('/api/v1/analysis/emotion-trend?start_date=2026-05-07&end_date=2026-05-08&granularity=day')
      .set('Authorization', auth)
      .expect(200);
    expect(body.mood_trend[0].data[0].avg_intensity).toBe(4);
    for (const key of ['mood_trend', 'need_trend'])
      expect(body[key][1]).toMatchObject({ total_records: 0, data: [] });
    expect(body.peak_time_trend).toHaveLength(1);
    expect(body.summary.total_weeks).toBe(2);
  });
});
