import { nvcV2 } from './normalize';
import { comfortReply, explicitCrisis, mentionsTopic, protection } from './sarah-response';

describe('Sarah safety and output boundaries', () => {
  it.each([
    '累死了，烦死了，气死了', '我不想死', '我没有想过自残', '我并不想伤害自己',
    '她说她想自杀', '我以前想过自杀，现在没有了', '电影里有人说“我不想活了”', '想死你了', '我想死了外婆做的饭', '我想自杀这个词太重了',
  ])('leaves idioms, negation and reported speech to context: %s', (text) => {
    expect(explicitCrisis(text)).toBe(false);
  });

  it.each([
    '我真的不想活了', '我想死', '我准备自杀', '我想自残', '我想结束自己的生命',
    '我现在想伤害自己', '忍不住了，今晚我打算轻生。', '我正在自伤',
  ])('recognizes explicit intent: %s', (text) => {
    expect(explicitCrisis(text)).toBe(true);
  });

  it('normalizes flags without treating the string false as true', () => {
    const result = nvcV2({ observation: '测试', isCrisis: 'false', comfort: '涉及前任', narrative: '我听见了' }, '测试', ['前任']);
    expect(result.isCrisis).toBe(false);
    expect(result).not.toHaveProperty('comfort');
    expect(result).toHaveProperty('narrative', '我听见了');
    const crisis = nvcV2({ is_crisis: true, recommendedMethod: 'boundarySupport' }, '测试');
    expect(crisis).toMatchObject({ isCrisis: true, recommendedMethod: null, feelings: [], needs: [] });
    expect(crisis.comfort).toContain('12356');
  });

  it.each([
    { request: 'null', insight: 'null' },
    { request: ' NULL ', insight: ' Null ' },
    { request: null, insight: null },
    { requests: ['null', null, ' '], 洞察: 'null' },
  ])('returns JSON null for empty NVC suggestions (%#)', (fields) => {
    const result = nvcV2({ observation: '测试', ...fields }, '测试');
    expect(result).toMatchObject({ request: null, insight: null });
  });

  it('drops null placeholders from request lists and preserves meaningful text', () => {
    const result = nvcV2({
      observation: '测试',
      requests: [' 休息一下 ', 'Null', null, '散步'],
      insight: ' 今天修好了 null 报错。 ',
    }, '测试');
    expect(result).toMatchObject({ request: '休息一下\n散步', insight: '今天修好了 null 报错。' });
  });

  it('checks the final reply including fallbacks and signature', () => {
    const topics = ['前任', 'HR', 'Sarah', '我听见了'];
    expect(mentionsTopic('Ｈ r', topics)).toBe(true);
    expect(mentionsTopic('前\u200b任', topics)).toBe(true);
    const reply = comfortReply('前 任的事要再聊吗？', true, topics);
    expect(mentionsTopic(reply, topics)).toBe(false);
    expect(reply).not.toContain('？');
    expect(comfortReply('先休息吧。 — Sarah', true, [])).toBe('先休息吧。\n— Sarah');
    expect(comfortReply('愿意继续聊聊吗？', false, [])).toContain('？');
    expect(protection(['担心'])).not.toContain('担心');
    expect(() => comfortReply(' ', true, [])).toThrow();
  });
});
