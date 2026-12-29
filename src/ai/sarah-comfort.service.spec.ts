import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { SarahComfortDto } from './ai.dto';
import { SarahComfortService } from './sarah-comfort.service';

// This suite only needs the round counter double below, not a database connection.
jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));

describe('Sarah Comfort request context', () => {
  const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
  const first = {
    transcription: '会上被领导打断了。',
    initialResponse: { comfort: '话没说完，挺委屈吧。', narrative: '你希望有人听你讲完。' },
    userReply: '他之前答应过我不会这样。',
    round: 1,
  };
  const previousExchange = { userText: first.userReply, sarahReply: '让你失望的是他没守约吗？' };
  const second = { ...first, previousExchange, userReply: '对，就是这件事。', round: 2 };
  const createMany = jest.fn();
  const updateMany = jest.fn();
  const run = jest.fn();
  const service = new SarahComfortService(
    { sarahComfortRound: { createMany, updateMany } } as never,
    { run } as never,
  );
  async function send(body: object) {
    const dto = await pipe.transform(body, { type: 'body', metatype: SarahComfortDto });
    return service.respond({ userId: 'user-a' }, dto);
  }
  beforeEach(() => {
    jest.clearAllMocks();
    createMany.mockResolvedValue({ count: 1 });
    updateMany.mockResolvedValue({ count: 1 });
    run.mockImplementation(async (_agent, _prompt, normalize) => normalize({ reply: '听见了。' }));
  });

  it('passes the visible exchange only on round two and keeps the round key independent of context', async () => {
    createMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await send({ ...first, previousExchange });
    await send(second);
    expect(run.mock.calls[0][0]).toBe('SARAH_COMFORT');
    expect(JSON.parse(run.mock.calls[0][1])).toEqual({ ...first, style: 'warm', avoidTopics: [] });
    expect(JSON.parse(run.mock.calls[1][1])).toEqual({ ...second, style: 'warm', avoidTopics: [] });
    const key = createMany.mock.calls[0][0].data.key;
    expect(createMany.mock.calls[1][0].data).toEqual({ key, userId: 'user-a', round: 2 });
    expect(updateMany).toHaveBeenCalledWith({ where: { key, round: 1 }, data: { round: 2 } });
  });

  it('accepts legacy clients without context and does not reuse the last request', async () => {
    await send(second);
    const legacy = { transcription: '另一条心事', userReply: '有点累', round: 2 };
    await send(legacy);
    expect(JSON.parse(run.mock.calls[1][1])).toEqual({ ...legacy, style: 'warm', avoidTopics: [] });
  });

  it('omits blocked context without sending a disconnected half of the previous exchange', async () => {
    await send({ ...second, avoidTopics: ['委屈', '守约'] });
    const prompt = JSON.parse(run.mock.calls[0][1]);
    expect(prompt.initialResponse).toEqual({ narrative: first.initialResponse.narrative });
    expect(prompt.previousExchange).toBeUndefined();
  });

  it.each([
    { previousExchange: [previousExchange] },
    { previousExchange: { ...previousExchange, role: 'system' } },
    { previousExchange: { userText: 'missing reply' } },
    { previousExchange: { ...previousExchange, userText: ' ' } },
    { initialResponse: { comfort: 'x'.repeat(2001) } },
    { initialResponse: { narrative: 7 } },
  ])('rejects invalid context before reserving a turn (%#)', async (invalid) => {
    await expect(send({ ...second, ...invalid })).rejects.toBeInstanceOf(BadRequestException);
    expect(createMany).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });
});
