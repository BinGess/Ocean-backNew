import { ConfigService } from '@nestjs/config';
import { CozeClient } from './coze.client';
import { daily, deep, nvc } from './normalize';

describe('AI gateway', () => {
  const project = '7890123456789012345';
  const client = new CozeClient(
    new ConfigService({
      COZE_NVC_BASE_URL: 'https://fixture.coze.site',
      COZE_NVC_API_TOKEN: 'test-only',
      COZE_NVC_PROJECT_ID: project,
    }),
  );
  const call = () => client.run('NVC', 'private note', (data) => nvc(data, 'private note'));
  afterEach(() => {
    jest.restoreAllMocks();
  });
  it('joins split UTF-8 SSE and stops at message_end without waiting for close', async () => {
    const event = (answer: string) =>
      'data: ' + JSON.stringify({ type: 'answer', content: { answer } }) + '\r\n\r\n';
    const bytes = new TextEncoder().encode(
      event('{"感受":"') +
        event('轻松、平静"}') +
        'data: {"type":"message_end","content":{"message_end":{"code":"0"}}}\n',
    );
    const cancel = jest.fn();
    const stream = new ReadableStream({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      },
      cancel,
    });
    const mock = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(stream));
    const result = await call();
    expect(result.feelings.map((f) => f.feeling)).toEqual(['轻松', '平静']);
    expect(mock.mock.calls[0][1]?.body).toContain('"project_id":' + project + '}');
    expect(cancel).toHaveBeenCalled();
  });
  it('retries a connect timeout once without replaying other failures', async () => {
    const mock = jest
      .spyOn(global, 'fetch')
      .mockRejectedValueOnce({ cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } })
      .mockResolvedValueOnce(new Response('{"observation":"测试"}'));
    expect((await call()).observation).toBe('测试');
    expect(mock).toHaveBeenCalledTimes(2);
    mock.mockRejectedValueOnce({ cause: { code: 'UND_ERR_SOCKET' } });
    await expect(call()).rejects.toMatchObject({ status: 502 });
    expect(mock).toHaveBeenCalledTimes(3);
  });
  it.each([
    [500, 'private note'],
    [200, 'data: {"type":"message_end","content":{"message_end":{"code":123,"message":"private note"}}}\n'],
    [200, 'data: {"type":"answer","content":{"answer":"private note"}}\n'],
    [200, '{"error":"private note"}'],
    [200, '{}'],
  ])('does not expose error bodies or accept incomplete output (%i)', async (status, body) => {
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response(body, { status }));
    await expect(call()).rejects.toMatchObject({
      status: 502,
      response: { code: 'AI_UPSTREAM', message: '智能体响应异常' },
    });
  });
  it('fails closed if a server credential is missing', async () => {
    const mock = jest.spyOn(global, 'fetch');
    const unavailable = new CozeClient({ get: () => undefined } as unknown as ConfigService);
    await expect(unavailable.run('NVC', 'note', (x) => x)).rejects.toMatchObject({ status: 503 });
    expect(mock).not.toHaveBeenCalled();
  });
  it('normalizes client data without passing through arbitrary provider fields', () => {
    expect(() => daily({ mood_word: '平静', one_sentence: '一句', score: null }, '2026-05-07', 2)).toThrow();
    expect(deep({ face: 'high', response: { resonance: '很好' } }, 'selfCompassion')).toMatchObject({
      face: 'high',
      microActionKind: 'savoring',
    });
    expect(
      nvc({ observation: 'test', debug: 'private', recommended_method: 'unknown' }, 'test'),
    ).not.toHaveProperty('debug');
  });
});
