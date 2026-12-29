import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AiAccess, AiGuard } from './ai-access';
import { AiController } from './ai.controller';
import { CozeClient } from './coze.client';
import { SarahComfortService } from './sarah-comfort.service';

@Module({
  imports: [AuthModule],
  controllers: [AiController],
  providers: [AiAccess, AiGuard, CozeClient, SarahComfortService],
})
export class AiModule {}
