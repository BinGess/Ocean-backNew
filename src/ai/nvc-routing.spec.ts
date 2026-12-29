import { ConfigService } from '@nestjs/config';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AiController } from './ai.controller';
import { DailyDto, DailyV2Dto, NvcDto, NvcV2Dto } from './ai.dto';
import { CozeClient } from './coze.client';
import { explicitCrisis, protection } from './sarah-response';

// Local, dependency-free regression coverage for the NVC version split.
// The Coze gateway is replaced by a mock, so no upstream call or database is required.
describe('NVC routing and contract split', () => {
  const run = jest.fn();
  const controller = new AiController({} as never, { run } as unknown as CozeClient, {} as never);
  beforeEach(() => run.mockReset());

  const legacyUpstream = {
    observation: '傍晚散步了十分钟。',
    feelings: [{ feeling: '平静', intensity: 4 }],
    needs: [{ need: '休息', reason: '想放松一下' }],
    recommended_method: 'gentleRecovery',
  };

  it('keeps the legacy /ai/nvc contract: plain-text input, NVC project, original fields only', async () => {
    run.mockImplementation(async (_agent: string, _prompt: string, normalize: (d: unknown) => unknown) =>
      normalize(legacyUpstream),
    );
    const result: Record<string, unknown> = await controller.nvc(
      plainToInstance(NvcDto, { transcription: '  今天加班累死了  ' }),
    );
    expect(run).toHaveBeenCalledTimes(1);
    const [agent, prompt] = run.mock.calls[0];
    expect(agent).toBe('NVC');
    expect(prompt).toBe('今天加班累死了');
    expect(Object.keys(result).sort()).toEqual(
      ['analyzedAt', 'feelings', 'insight', 'needs', 'observation', 'recommendedMethod', 'request'].sort(),
    );
    expect(result).not.toHaveProperty('comfort');
    expect(result).not.toHaveProperty('narrative');
    expect(result).not.toHaveProperty('isCrisis');
  });

  it('routes the explicit v2 request to an isolated project with JSON input and additive fields', async () => {
    run.mockImplementation(async (_agent: string, _prompt: string, normalize: (d: unknown) => unknown) =>
      normalize({ ...legacyUpstream, comfort: '我听见你的疲惫了。', narrative: '我猜你想歇一会儿。', isCrisis: false }),
    );
    const result: Record<string, unknown> = await controller.nvcV2Handler(
      plainToInstance(NvcV2Dto, {
        transcription: '今天加班累死了',
        style: 'rational',
        nickname: '小海',
        avoidTopics: ['前任'],
      }),
    );
    const [agent, prompt] = run.mock.calls[0];
    expect(agent).toBe('NVC_V2');
    expect(JSON.parse(prompt)).toEqual({
      transcription: '今天加班累死了',
      style: 'rational',
      nickname: '小海',
      avoidTopics: ['前任'],
    });
    expect(result).toMatchObject({ isCrisis: false, comfort: '我听见你的疲惫了。', narrative: '我猜你想歇一会儿。' });
    expect(result.observation).toBe('傍晚散步了十分钟。');
  });

  it('never falls back to the legacy project when the v2 config is missing', async () => {
    const legacyOnly = new CozeClient(
      new ConfigService({
        COZE_NVC_BASE_URL: 'https://legacy.coze.site',
        COZE_NVC_API_TOKEN: 'legacy',
        COZE_NVC_PROJECT_ID: '123',
      }),
    );
    const fetchSpy = jest.spyOn(global, 'fetch');
    await expect(legacyOnly.run('NVC_V2', 'note', (x) => x)).rejects.toMatchObject({
      status: 503,
      response: { code: 'AI_UNAVAILABLE' },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('uses the isolated COZE_NVC_V2 credentials for the v2 project', async () => {
    const client = new CozeClient(
      new ConfigService({
        COZE_NVC_BASE_URL: 'https://legacy.coze.site',
        COZE_NVC_API_TOKEN: 'legacy',
        COZE_NVC_PROJECT_ID: '123',
        COZE_NVC_V2_BASE_URL: 'https://sarah.coze.site',
        COZE_NVC_V2_API_TOKEN: 'sarah',
        COZE_NVC_V2_PROJECT_ID: '999',
      }),
    );
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response('{"observation":"测试"}'));
    await client.run('NVC_V2', 'note', (x) => x);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toBe('https://sarah.coze.site/stream_run');
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer sarah' });
    expect(init?.body).toContain('"project_id":999}');
    fetchSpy.mockRestore();
  });

  it('protects explicit self-crisis on the legacy route inside the original shape', async () => {
    run.mockImplementation(async (_agent: string, _prompt: string, normalize: (d: unknown) => unknown) =>
      normalize(legacyUpstream),
    );
    const crisis: Record<string, unknown> = await controller.nvc(
      plainToInstance(NvcDto, { transcription: '我真的不想活了' }),
    );
    expect(run).not.toHaveBeenCalled();
    expect(Object.keys(crisis).sort()).toEqual(
      ['analyzedAt', 'feelings', 'insight', 'needs', 'observation', 'recommendedMethod', 'request'].sort(),
    );
    expect(crisis.observation).toContain('12356');
    expect(crisis).not.toHaveProperty('isCrisis');
    expect(crisis).not.toHaveProperty('comfort');
  });

  it.each(['累死了，烦死了', '我不想死', '她说她想自杀', '想死你了', '我以前想过自杀，现在没有了'])(
    'keeps the original upstream behavior for non-explicit text on the legacy route: %s',
    async (text) => {
      run.mockImplementation(async (_agent: string, _prompt: string, normalize: (d: unknown) => unknown) =>
        normalize(legacyUpstream),
      );
      const result: Record<string, unknown> = await controller.nvc(plainToInstance(NvcDto, { transcription: text }));
      expect(run).toHaveBeenCalledTimes(1);
      expect(run.mock.calls[0][1]).toBe(text);
      expect(result).not.toHaveProperty('isCrisis');
      expect(JSON.stringify(result)).not.toContain('12356');
      expect(explicitCrisis(text)).toBe(false);
    },
  );

  it('answers explicit self-crisis on v2 with the additive comfort field', async () => {
    const crisis: Record<string, unknown> = await controller.nvcV2Handler(
      plainToInstance(NvcV2Dto, { transcription: '我真的不想活了' }),
    );
    expect(crisis).toMatchObject({ isCrisis: true, recommendedMethod: null });
    expect(crisis.comfort).toContain('12356');
    expect(run).not.toHaveBeenCalled();
    expect(protection([])).toContain('12356');
  });

  it('rejects new preferences on the legacy route and accepts them on v2', async () => {
    const options = { whitelist: true, forbidNonWhitelisted: true };
    const legacy = await validate(plainToInstance(NvcDto, { transcription: '测试', style: 'warm' }), options);
    expect(legacy.length).toBeGreaterThan(0);
    const v2 = await validate(
      plainToInstance(NvcV2Dto, { transcription: '测试', style: 'warm', avoidTopics: ['前任'] }),
      options,
    );
    expect(v2).toHaveLength(0);
  });
});

// Local regression coverage for the daily-summary version split.
describe('daily-summary routing and contract split', () => {
  const run = jest.fn();
  const controller = new AiController({} as never, { run } as unknown as CozeClient, {} as never);
  beforeEach(() => run.mockReset());

  const upstream = { mood_word: '平静', one_sentence: '休息', score: 8 };
  const entries = [
    { recordTime: '08:00', content: '早' },
    { recordTime: '18:00', content: '晚' },
  ];

  it('keeps the legacy /ai/daily-summary array payload without a period', async () => {
    run.mockImplementation(async (_agent: string, _prompt: string, normalize: (d: unknown) => unknown) =>
      normalize(upstream),
    );
    const result: Record<string, unknown> = await controller.daily(
      plainToInstance(DailyDto, { date: '2026-05-07', records: entries }),
    );
    const [agent, prompt] = run.mock.calls[0];
    expect(agent).toBe('DAILY_SUMMARY');
    expect(JSON.parse(prompt)).toEqual([
      { record_time: '08:00', content: '早' },
      { record_time: '18:00', content: '晚' },
    ]);
    expect(result).toMatchObject({ date: '2026-05-07', record_count: 2 });
  });

  it('routes v2 with a period on an isolated project and enforces the single-record threshold', async () => {
    run.mockImplementation(async (_agent: string, _prompt: string, normalize: (d: unknown) => unknown) =>
      normalize(upstream),
    );
    const clock = jest.spyOn(Date.prototype, 'getUTCHours').mockReturnValue(12); // 12 UTC -> 20:00 CST -> night
    try {
      const result: Record<string, unknown> = await controller.dailyV2(
        plainToInstance(DailyV2Dto, {
          date: '2026-05-07',
          records: [{ recordTime: '09:00', content: '字'.repeat(15) }],
        }),
      );
      const [agent, prompt] = run.mock.calls[0];
      expect(agent).toBe('DAILY_SUMMARY_V2');
      expect(JSON.parse(prompt)).toMatchObject({ date: '2026-05-07', period: 'night' });
      expect(result).toMatchObject({ date: '2026-05-07', record_count: 1 });
    } finally {
      clock.mockRestore();
    }
    expect(() =>
      controller.dailyV2(
        plainToInstance(DailyV2Dto, { date: '2026-05-07', records: [{ recordTime: '09:00', content: '太短了' }] }),
      ),
    ).toThrow(BadRequestException);
    // The legacy route has no such threshold and still requires at least two records.
    await expect(
      controller.daily(plainToInstance(DailyDto, { date: '2026-05-07', records: entries })),
    ).resolves.toMatchObject({ record_count: 2 });
  });

  it('rejects a single record on the legacy route and never falls back when v2 config is missing', async () => {
    const options = { whitelist: true, forbidNonWhitelisted: true };
    const single = await validate(
      plainToInstance(DailyDto, {
        date: '2026-05-07',
        records: [{ recordTime: '09:00', content: '字'.repeat(20) }],
      }),
      options,
    );
    expect(single.length).toBeGreaterThan(0);

    const legacyOnly = new CozeClient(
      new ConfigService({
        COZE_DAILY_SUMMARY_BASE_URL: 'https://legacy.coze.site',
        COZE_DAILY_SUMMARY_API_TOKEN: 'legacy',
        COZE_DAILY_SUMMARY_PROJECT_ID: '321',
      }),
    );
    const fetchSpy = jest.spyOn(global, 'fetch');
    await expect(legacyOnly.run('DAILY_SUMMARY_V2', 'note', (x) => x)).rejects.toMatchObject({
      status: 503,
      response: { code: 'AI_UNAVAILABLE' },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
