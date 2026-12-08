import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module';
import { AiConfig } from './ai.config';
import { AiController } from './ai.controller';
import { AiRateLimitService } from './ai-rate-limit.service';
import { AiService } from './ai.service';
import { AiUpstreamClient } from './ai-upstream.client';
import { AiUrlPolicy } from './ai-url.policy';

/** AI 转发模块：只注册转发所需依赖，不导入 Prisma 或 Redis，保证服务端不持久化凭证。 */
@Module({
  imports: [AuthModule, ConfigModule],
  controllers: [AiController],
  providers: [
    AiConfig,
    AiService,
    AiUrlPolicy,
    AiUpstreamClient,
    AiRateLimitService,
  ],
})
export class AiModule {}
