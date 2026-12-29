import type { NvcV2Dto } from './ai.dto';

export function sarahInput(dto: NvcV2Dto) {
  return {
    transcription: dto.transcription.trim(),
    style: dto.style ?? 'warm',
    nickname: dto.nickname?.trim() || undefined,
    avoidTopics: dto.avoidTopics?.map((s) => s.trim()).filter(Boolean) ?? [],
  };
}

function compact(value: string) {
  return value.normalize('NFKC').replace(/[\s\p{Cf}]/gu, '').toLowerCase();
}

export function mentionsTopic(value: string, topics: string[]) {
  const content = compact(value);
  return topics.some((topic) => {
    const term = compact(topic);
    return term && content.includes(term);
  });
}

// Fast path for explicit first-person statements. Leave ambiguous context to the model.
export function explicitCrisis(value: string) {
  const clauses = compact(value.replace(/\n/g, '。')).split(/[。,!?;]/);
  return clauses.some((clause) => {
    // Only strip a bounded set of present/future and first-person qualifiers.
    const statement = clause.replace(
      /^(?:我|此刻|现在|今天|今晚|明天|其实|真的|已经|马上|就|还是|实在|有点|很|好){0,8}/,
      '',
    );
    const intent = /^(?:想要?|要|打算|决定|计划|准备|正在|正在考虑)(?:去|要|自己)?(?:轻生|自杀|自残|自伤|伤害自己|结束(?:自己|我)?的?生命|结束这一生)/;
    const deathWish = /^(?:不想再?活(?:下去)?|想死)/;
    const match = statement.match(intent) ?? statement.match(deathWish);
    if (!match) return false;
    // A longer sentence may change the meaning (e.g. 想死你了).
    return /^(?:了|啊|吧|算了|怎么办|求救|救救我){0,3}$/.test(statement.slice(match[0].length));
  });
}

export function crisisFlag(data: { isCrisis?: unknown; is_crisis?: unknown }) {
  const flag = data.isCrisis ?? data.is_crisis;
  return flag === true || flag === 'true';
}

export function protection(topics: string[]) {
  const lead = [
    '听到你这么难受，我很担心你的安全。请先去有人的地方，让信任的人陪着你。',
    '此刻请找身边的人陪伴，别独自承受。',
  ].find((s) => !mentionsTopic(s, topics));
  const phone = ['请拨打 24 小时心理援助热线 12356。', '请拨打 12356。', '12356']
    .find((s) => !mentionsTopic(s, topics));
  return (lead ?? '') + (phone ?? '12356');
}

export function comfortReply(raw: unknown, last: boolean, topics: string[]) {
  if (typeof raw !== 'string' || !raw.trim()) throw Error();
  const body = raw.trim().replace(/\s*[—–-]\s*Sarah\s*$/i, '').trim();
  const invitesMore = /[?？]|(?:吗|呢)[。！…\s]*$|再(?:跟我|和我)?(?:说|聊)|继续(?:说|聊)|随时来找我|愿意告诉我/.test(body);
  const fallback = last
    ? ['我听见了。今天先聊到这里，慢慢呼一口气，照顾好自己。', '辛苦了，先歇一会儿吧。']
    : ['我在听。这一刻的难受，可以先让它待一会儿。', '谢谢你愿意说出来。'];
  const choices = last && invitesMore ? fallback : [body, ...fallback];
  const safe = [...choices, '🤍', '🫂'].find((s) => s && !mentionsTopic(s, topics));
  if (!safe) throw Error();
  const signed = safe + '\n— Sarah';
  return last && !mentionsTopic(signed, topics) ? signed : safe;
}
