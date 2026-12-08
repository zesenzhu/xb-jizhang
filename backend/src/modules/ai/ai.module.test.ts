import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { AuthGuard } from '../auth/auth.guard';
import { PrismaModule } from '../prisma/prisma.module';
import { AiModule } from './ai.module';
import { AiService } from './ai.service';

describe('AiModule', () => {
  it('给定完整依赖，当编译模块，则能解析 AI 服务和登录守卫', async () => {
    process.env.DATABASE_URL =
      'postgresql://user:password@127.0.0.1:5432/jizhang';
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        PrismaModule,
        AiModule,
      ],
    }).compile();

    expect(moduleRef.get(AiService)).toBeInstanceOf(AiService);
    expect(moduleRef.get(AuthGuard)).toBeInstanceOf(AuthGuard);
    await moduleRef.close();
  });
});
