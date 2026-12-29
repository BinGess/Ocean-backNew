import { BadGatewayException, INestApplication, ValidationPipe } from '@nestjs/common';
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
    if (agent === 'SARAH_COMFORT') return normalize({ reply: '你还想聊聊吗？', isCrisis: false });
    if (agent === 'NVC_V2') return normalize({ observation: '加班', isCrisis: false });
    if (agent === 'NVC') return normalize({ feelings: [{ feeling: '平静', intensity: 4 }] });
    if (agent === 'DAILY_SUMMARY') return normalize({ mood_word: '平静', one_sentence: '休息', score: 8 });
    if (agent === 'DAILY_SUMMARY_V2') return normalize({ mood_word: '平静', one_sentence: '休息', score: 8 });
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
  async function register() {
    const { body } = await api()
      .post('/auth/register')
      .send({ email: randomUUID() + '@example.com', password: 'StrongerPass123' })
      .expect(201);
    users.push(body.user.id);
    return 'Bearer ' + body.accessToken;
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
  });
  beforeEach(async () => {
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
    const followUp = { ...input, userReply: '我还想说', round: 1 };
    await post('ai/sarah-comfort', followUp, 'Bearer invalid').expect(401);
    await post('ai/nvc', input, guest).expect(200);
    await post('ai/sarah-comfort', followUp, guest).expect(200);
    await post('ai/nvc', input, guest).expect(200);
    await post('ai/sarah-comfort', { ...followUp, round: 2 }, guest).expect(429);
    await post('ai/nvc', input, guest).expect(429);
    const { createHash } = await import('crypto');
    const digest = createHash('sha256').update(body.guestToken).digest('hex');
    await db.aiGuest.update({ where: { digest }, data: { expiresAt: new Date(0) } });
    await post('ai/nvc', input, guest).expect(401);
    await post('ai/sarah-comfort', followUp, guest).expect(401);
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

  it('keeps the legacy NVC contract and serves Sarah preferences only on the explicit v2 route', async () => {
    const input = { transcription: '今天加班累死了' };
    const legacy = await post('ai/nvc', input).expect(200);
    expect(legacy.body).toMatchObject({ observation: '今天加班累死了', recommendedMethod: null });
    expect(legacy.body).not.toHaveProperty('isCrisis');
    expect(legacy.body).not.toHaveProperty('comfort');
    expect(coze).toHaveBeenLastCalledWith('NVC', input.transcription, expect.any(Function));

    // New preferences are rejected on the legacy route instead of being silently inferred.
    await post('ai/nvc', { ...input, style: 'rational' }).expect(400);
    await post('ai/nvc', { ...input, avoidTopics: [123] }).expect(400);
    await post('ai/nvc-v2', { ...input, style: 'other' }).expect(400);

    const prefs = { style: 'rational', nickname: '小海', avoidTopics: ['前任'] };
    const before = coze.mock.calls.length;
    const extra = { comfort: '我听见你的疲惫了。', narrative: '我猜你现在很想歇一会儿。', isCrisis: false };
    coze.mockImplementationOnce(async (_, __, normalize) => normalize({ observation: '加班', ...extra }));
    const v2 = await post('ai/nvc-v2', { ...input, ...prefs }).expect(200);
    expect(v2.body).toMatchObject(extra);
    const [agent, prompt] = coze.mock.calls[before];
    expect(agent).toBe('NVC_V2');
    expect(JSON.parse(prompt)).toEqual({ ...input, ...prefs });

    const crisis = await post('ai/nvc-v2', { transcription: '我想结束自己的生命' }).expect(200);
    expect(crisis.body).toMatchObject({ isCrisis: true, recommendedMethod: null });
    expect(crisis.body.comfort).toContain('12356');

    // Legacy route keeps the original six-field shape and surfaces protection in observation.
    const callsBefore = coze.mock.calls.length;
    const legacyCrisis = await post('ai/nvc', { transcription: '我想结束自己的生命' }).expect(200);
    expect(legacyCrisis.body).toMatchObject({ observation: expect.stringContaining('12356') });
    expect(legacyCrisis.body).not.toHaveProperty('isCrisis');
    expect(coze).toHaveBeenCalledTimes(callsBefore);
  });

  it('checks the v2 single-entry threshold after trimming and uses Beijing generation time', async () => {
    const summary = (content: string) => post('ai/daily-summary-v2', {
      date: '2026-05-07', records: [{ recordTime: '09:00', content }],
    });
    await summary('  ' + '字'.repeat(14) + '  ').expect(400);
    for (const [hour, period] of [[11, 'day'], [12, 'night']] as const) {
      const clock = jest.spyOn(Date.prototype, 'getUTCHours').mockReturnValue(hour);
      try {
        const { body } = await summary('字'.repeat(15)).expect(200);
        expect(body).toMatchObject({ record_count: 1, one_sentence: '休息' });
        expect(coze).toHaveBeenLastCalledWith('DAILY_SUMMARY_V2', expect.any(String), expect.any(Function));
        expect(JSON.parse(coze.mock.calls.at(-1)![1])).toMatchObject({ date: '2026-05-07', period });
      } finally {
        clock.mockRestore();
      }
    }
    // The legacy route keeps the original two-record minimum and no single-entry threshold.
    await post('ai/daily-summary', {
      date: '2026-05-07', records: [{ recordTime: '09:00', content: '字'.repeat(30) }],
    }).expect(400);
  });

  it('reserves one reply per turn across concurrent requests and closes after turn two', async () => {
    const path = 'ai/sarah-comfort';
    const first = { transcription: '会议被打断', userReply: '我很委屈', round: 1, nickname: '小海' };
    for (const round of [0, 1.5, '1']) await post(path, { ...first, round }).expect(400);
    await post(path, { ...first, userReply: ' ' }).expect(400);
    const results = await Promise.all([post(path, first), post(path, first)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 200)?.body).toEqual({ reply: '你还想聊聊吗？' });
    expect(JSON.parse(coze.mock.calls.at(-1)![1])).toMatchObject({ ...first, style: 'warm' });
    const last = await post(path, { ...first, userReply: '其实也有点生气', round: 2 }).expect(200);
    expect(last.body.reply).toMatch(/— Sarah$/);
    expect(last.body.reply).not.toMatch(/[?？]/);
    await post(path, { ...first, round: 3 }).expect(409);
    await post(path, { ...first, style: 'brief' }).expect(409);
    const other = await register();
    await post(path, { ...first, round: 3 }, other).expect(200);
    expect(JSON.parse(coze.mock.calls.at(-1)![1]).round).toBe(2);
  });

  it('protects immediately, filters disallowed topics and releases reservations on upstream failure', async () => {
    const path = 'ai/sarah-comfort';
    const first = { transcription: '周一', userReply: '气死了', round: 1, avoidTopics: ['前任'] };
    coze.mockRejectedValueOnce(new BadGatewayException());
    await post(path, first).expect(502);
    coze.mockImplementationOnce(async (_, __, normalize) => normalize({ reply: '聊聊前任吧' }));
    const { body } = await post(path, first).expect(200);
    expect(body.reply).not.toContain('前任');
    const count = coze.mock.calls.length;
    const crisis = await post(path, { ...first, userReply: '我现在想伤害自己', round: 2 }).expect(200);
    expect(crisis.body).toEqual({ reply: expect.stringContaining('12356') });
    expect(coze).toHaveBeenCalledTimes(count);
    coze.mockImplementationOnce(async (_, __, normalize) => normalize({ isCrisis: true }));
    const flagged = await post(path, { ...first, transcription: '周二' }).expect(200);
    expect(flagged.body).toEqual({ reply: expect.stringContaining('12356') });
    await post(path, { ...first, transcription: '周二', round: 2 }).expect(409);
  });

  it('round-trips Sarah NVC JSONB via records, sync push, snapshot and change payloads', async () => {
    const item = record('sarah');
    const nvc = { ...item.nvc, comfort: '在听', narrative: '我听你说', isCrisis: false, future: 'ok' };
    const created = await api().post('/records').set('Authorization', auth).send({ ...item, nvc }).expect(201);
    expect(created.body.data.nvc).toEqual(nvc);
    const changed = { ...nvc, isCrisis: true };
    await api().post('/sync/push').set('Authorization', auth)
      .send({ records: [{ ...item, nvc: changed, updatedAt: '2026-05-07T08:02:00Z' }] }).expect(201);
    const listed = await api().get('/records').set('Authorization', auth).expect(200);
    const snapshot = await api().get('/sync/snapshot').set('Authorization', auth).expect(200);
    const pull = await api().get('/sync/pull?cursor=0').set('Authorization', auth).expect(200);
    expect(listed.body.data[0].nvc).toEqual(changed);
    expect(snapshot.body.records[0].nvc).toEqual(changed);
    expect(pull.body.changes.map((change) => change.payload.nvc)).toEqual([nvc, changed]);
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
