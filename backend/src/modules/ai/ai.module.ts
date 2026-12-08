import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module';
import { AccountModule } from '../account/account.module';
import { CategoryModule } from '../category/category.module';
import { LedgerMemberModule } from '../ledger-member/ledger-member.module';
import { LedgerModule } from '../ledger/ledger.module';
import { StatisticsModule } from '../statistics/statistics.module';
import { TransactionModule } from '../transaction/transaction.module';
import { AiConfig } from './ai.config';
import { AiLedgerContextService } from './ai-ledger-context.service';
import { AiSseWriter } from './ai-sse.writer';
import { AiToolChatService } from './ai-tool-chat.service';
import { AiToolsService } from './ai-tools.service';
import { AiController } from './ai.controller';
import { AiRateLimitService } from './ai-rate-limit.service';
import { AiService } from './ai.service';
import { AiUpstreamClient } from './ai-upstream.client';
import { AiUrlPolicy } from './ai-url.policy';

/** AI 转发模块：只注册转发所需依赖，不导入 Prisma 或 Redis，保证服务端不持久化凭证。 */
@Module({
  imports: [
    AuthModule,
    ConfigModule,
    LedgerModule,
    LedgerMemberModule,
    StatisticsModule,
    TransactionModule,
    CategoryModule,
    AccountModule,
  ],
  controllers: [AiController],
  providers: [
    AiConfig,
    AiService,
    AiUrlPolicy,
    AiUpstreamClient,
    AiRateLimitService,
    AiSseWriter,
    AiLedgerContextService,
    AiToolsService,
    AiToolChatService,
  ],
})
export class AiModule {}
