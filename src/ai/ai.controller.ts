import { BadRequestException, Body, Controller, Header, HttpCode, Ip, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AiAccess, AiGuard, AiRequest } from './ai-access';
import { DailyDto, DailyV2Dto, DeepDto, NvcDto, NvcV2Dto, SarahComfortDto } from './ai.dto';
import { CozeClient } from './coze.client';
import { methods } from './methods';
import { daily, deep, nvc, nvcProtection, nvcV2 } from './normalize';
import { SarahComfortService } from './sarah-comfort.service';
import { explicitCrisis, sarahInput } from './sarah-response';

@ApiTags('ai')
@Controller('api/v1')
export class AiController {
  constructor(
    private readonly access: AiAccess,
    private readonly coze: CozeClient,
    private readonly comfort: SarahComfortService,
  ) {}

  @Post('ai/guest-token')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  issue(@Ip() ip: string) {
    return this.access.issue(ip);
  }

  // Legacy route kept for existing clients: plain-text input, COZE_NVC project, original response contract.
  // An explicit self-crisis statement still returns the original shape, with protection in `observation`.
  @Post('ai/nvc')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiBearerAuth()
  @UseGuards(AiGuard)
  nvc(@Body() dto: NvcDto) {
    const input = dto.transcription.trim();
    if (explicitCrisis(input)) return nvcProtection();
    return this.coze.run('NVC', input, (data) => nvc(data, input));
  }

  // Sarah 2.0 NVC. Isolated upstream project and JSON input; never falls back to COZE_NVC.
  @Post('ai/nvc-v2')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiBearerAuth()
  @UseGuards(AiGuard)
  nvcV2Handler(@Body() dto: NvcV2Dto) {
    const input = sarahInput(dto);
    const normalize = (data: unknown) => nvcV2(data, input.transcription, input.avoidTopics);
    if (explicitCrisis(input.transcription)) return normalize({ isCrisis: true });
    return this.coze.run('NVC_V2', JSON.stringify(input), normalize);
  }

  @Post('ai/sarah-comfort')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiBearerAuth()
  @UseGuards(AiGuard)
  sarahComfort(@Body() dto: SarahComfortDto, @Req() req: AiRequest) {
    return this.comfort.respond(req.aiIdentity, dto);
  }

  // Legacy route kept for existing clients: array payload, no period, original DAILY_SUMMARY project.
  @Post('ai/daily-summary')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiBearerAuth()
  @UseGuards(AiGuard)
  daily(@Body() dto: DailyDto) {
    const entries = dto.records.map(({ recordTime, content }) => ({ record_time: recordTime, content }));
    return this.coze.run('DAILY_SUMMARY', JSON.stringify(entries), (data) =>
      daily(data, dto.date, entries.length),
    );
  }

  // Sarah 2.0 daily note. Isolated upstream project; never falls back to COZE_DAILY_SUMMARY.
  @Post('ai/daily-summary-v2')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiBearerAuth()
  @UseGuards(AiGuard)
  dailyV2(@Body() dto: DailyV2Dto) {
    const records = dto.records.map(({ recordTime, content }) => ({ record_time: recordTime, content }));
    if (records.length === 1 && Array.from(records[0].content.trim()).length < 15) {
      throw new BadRequestException('只有一条记录时，内容至少需要 15 字');
    }
    const hourCst = (new Date().getUTCHours() + 8) % 24;
    const prompt = JSON.stringify({ date: dto.date, period: hourCst >= 20 ? 'night' : 'day', records });
    return this.coze.run('DAILY_SUMMARY_V2', prompt, (data) => daily(data, dto.date, records.length));
  }

  @Post('ai/deep-analysis')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiBearerAuth()
  @UseGuards(AiGuard)
  deep(@Body() dto: DeepDto) {
    return this.coze.run(methods[dto.methodType].agent, dto.transcription.trim(), (data) =>
      deep(data, dto.methodType),
    );
  }
}
