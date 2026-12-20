import { Body, Controller, Header, HttpCode, Ip, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AiAccess, AiGuard } from './ai-access';
import { DailyDto, DeepDto, NvcDto } from './ai.dto';
import { CozeClient } from './coze.client';
import { methods } from './methods';
import { daily, deep, nvc } from './normalize';

@ApiTags('ai')
@Controller('api/v1')
export class AiController {
  constructor(
    private readonly access: AiAccess,
    private readonly coze: CozeClient,
  ) {}

  @Post('ai/guest-token')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  issue(@Ip() ip: string) {
    return this.access.issue(ip);
  }

  @Post('ai/nvc')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiBearerAuth()
  @UseGuards(AiGuard)
  nvc(@Body() dto: NvcDto) {
    const input = dto.transcription.trim();
    return this.coze.run('NVC', input, (data) => nvc(data, input));
  }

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
