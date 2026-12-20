import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsISO8601,
  IsObject,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Method, methods } from './methods';

export class NvcDto {
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  @MaxLength(12000)
  transcription!: string;
}

export class DeepDto extends NvcDto {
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
