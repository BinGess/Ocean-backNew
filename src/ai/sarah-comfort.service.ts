import { ConflictException, Injectable } from '@nestjs/common';
import { createHmac } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AiIdentity } from './ai-access';
import { SarahComfortDto } from './ai.dto';
import { CozeClient } from './coze.client';
import { comfortReply, crisisFlag, explicitCrisis, mentionsTopic, protection, sarahInput } from './sarah-response';

// Context belongs to this request only. Never use it to identify or persist a conversation.
function followUpContext(dto: SarahComfortDto, topics: string[]) {
  const allowed = (value?: string) => value && !mentionsTopic(value, topics) ? value.trim() : undefined;
  const comfort = allowed(dto.initialResponse?.comfort);
  const narrative = allowed(dto.initialResponse?.narrative);
  const previous = dto.round === 2 ? dto.previousExchange : undefined;
  const userText = allowed(previous?.userText);
  const sarahReply = allowed(previous?.sarahReply);
  return {
    ...(comfort || narrative ? { initialResponse: { comfort, narrative } } : {}),
    // A partial exchange could make a reply look like it answered a different question.
    ...(userText && sarahReply ? { previousExchange: { userText, sarahReply } } : {}),
  };
}

@Injectable()
export class SarahComfortService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly coze: CozeClient,
  ) {}

  async respond(identity: AiIdentity, dto: SarahComfortDto) {
    const input = sarahInput(dto);
    const userReply = dto.userReply.trim();
    const topics = input.avoidTopics;
    const round = dto.round >= 2 ? 2 : 1;
    // No record ID in the mobile contract. Never store the text or the guest token.
    const key = createHmac('sha256', process.env.JWT_ACCESS_SECRET || 'local-only')
      .update(JSON.stringify(['sarah-comfort', identity, input.transcription.normalize('NFC')]))
      .digest('hex');
    const rounds = this.prisma.sarahComfortRound;
    if (explicitCrisis(userReply) || explicitCrisis(input.transcription)) {
      // Protection remains accessible after the last turn and without a configured LLM.
      await rounds.upsert({ where: { key }, create: { key, ...identity, round: 2 }, update: { round: 2 } });
      return { reply: protection(topics) };
    }

    // Atomically reserve a new conversation or advance 1 -> 2 across API replicas.
    // Accept a final turn on its own when the client handled round 1 locally.
    const created = await rounds.createMany({ data: { key, ...identity, round }, skipDuplicates: true });
    if (!created.count) {
      const advanced = round === 2
        ? await rounds.updateMany({ where: { key, round: 1 }, data: { round: 2 } })
        : null;
      if (!advanced?.count) {
        throw new ConflictException({ code: 'SARAH_ROUND_LIMIT', message: '这一轮已经回应过了' });
      }
    }

    const prompt = JSON.stringify({ ...input, ...followUpContext(dto, topics), userReply, round });
    const result = await this.coze.run('SARAH_COMFORT', prompt, (data) => {
      const crisis = crisisFlag(data);
      const reply = crisis ? protection(topics) : comfortReply(data.reply, round === 2, topics);
      return { crisis, reply };
    }).catch(async (error) => {
      // Allow retry after an upstream failure without rolling back a later turn.
      if (created.count) await rounds.deleteMany({ where: { key, round } });
      else await rounds.updateMany({ where: { key, round: 2 }, data: { round: 1 } });
      throw error;
    });
    if (result.crisis && round === 1) {
      await rounds.updateMany({ where: { key, round: 1 }, data: { round: 2 } });
    }
    return { reply: result.reply };
  }
}
