import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsISO8601,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Method, methods } from './methods';

class TranscriptionDto {
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  @MaxLength(12000)
  transcription!: string;
}

const styles = ['warm', 'rational', 'brief'] as const;

// Legacy route contract: only transcription. New preferences must use the v2 route.
export class NvcDto extends TranscriptionDto {}

class NvcPreferencesDto extends TranscriptionDto {
  @ApiPropertyOptional({ enum: styles, default: 'warm' })
  @IsOptional()
  @IsIn(styles)
  style?: (typeof styles)[number] = 'warm';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  nickname?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  avoidTopics?: string[];
}

export class NvcV2Dto extends NvcPreferencesDto {}

class InitialResponseDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(2000)
  comfort?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(2000)
  narrative?: string;
}

class PreviousExchangeDto {
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  @MaxLength(12000)
  userText!: string;

  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  @MaxLength(2000)
  sarahReply!: string;
}

export class SarahComfortDto extends NvcPreferencesDto {
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  @MaxLength(12000)
  userReply!: string;

  @ApiProperty({ minimum: 1, description: '第 2 轮及以上均按最后一轮处理' })
  @IsInt()
  @Min(1)
  round!: number;

  @ApiPropertyOptional({ type: InitialResponseDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => InitialResponseDto)
  initialResponse?: InitialResponseDto;

  @ApiPropertyOptional({ type: PreviousExchangeDto, description: '仅第二轮使用第一轮问答' })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PreviousExchangeDto)
  previousExchange?: PreviousExchangeDto;
}

export class DeepDto extends TranscriptionDto {
  @ApiProperty({ enum: Object.keys(methods) })
  @IsIn(Object.keys(methods))
  methodType!: Method;
}

class DailyEntry {
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  @MaxLength(64)
  recordTime!: string;

  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  @MaxLength(12000)
  content!: string;
}

// Legacy /ai/daily-summary contract: at least two records, no single-entry threshold.
export class DailyDto {
  @ApiProperty({ example: '2026-05-07' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  date!: string;

  @ApiProperty({ type: [DailyEntry] })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(100)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => DailyEntry)
  records!: DailyEntry[];
}

// Sarah 2.0 daily note (explicit /ai/daily-summary-v2 route): one record is allowed.
export class DailyV2Dto {
  @ApiProperty({ example: '2026-05-07' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  date!: string;

  @ApiProperty({ type: [DailyEntry] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => DailyEntry)
  records!: DailyEntry[];
}
