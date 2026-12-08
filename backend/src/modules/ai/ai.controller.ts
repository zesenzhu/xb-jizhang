import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { AuthUser } from '../../common/auth/authenticated-request';
import { RawHttpResponse } from '../../common/http/raw-response.decorator';
import { AuthGuard } from '../auth/auth.guard';
import { AiProxyException } from './ai.errors';
import { AiService } from './ai.service';
import { AiChatDto } from './dto/chat.dto';
import { AiModelsDto } from './dto/models.dto';
import { AiTestConnectionDto } from './dto/test-connection.dto';

/**
 * AI 助手通用转发接口。
 *
 * 只依赖用户登录态，不读取账本资源；Base URL、Key 和正文只在本次请求内使用。
 */
@Controller('ai')
@UseGuards(AuthGuard)
export class AiController {
  constructor(private readonly aiService: AiService) {}

  /**
   * 获取模型列表。
   *
   * 成功或业务失败都写 no-store；429 的 Retry-After 必须在异常过滤器输出响应体前设置。
   */
  @Post('models')
  @HttpCode(HttpStatus.OK)
  async models(
    @CurrentUser() user: AuthUser,
    @Body() dto: AiModelsDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    try {
      return await this.aiService.listModels(user.id, dto);
    } catch (error) {
      this.applyRetryAfter(error, res);
      throw error;
    }
  }

  /** 测试地址、Key 和模型；不保存配置，也不影响前端已有的本地配置。 */
  @Post('test')
  @HttpCode(HttpStatus.OK)
  async test(
    @CurrentUser() user: AuthUser,
    @Body() dto: AiTestConnectionDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    try {
      return await this.aiService.testConnection(user.id, dto);
    } catch (error) {
      this.applyRetryAfter(error, res);
      throw error;
    }
  }

  /**
   * 流式对话。
   *
   * 使用 @Res() 直接写 SSE 并跳过统一 JSON 外壳；写头后若 Service 仍抛错，
   * 只能结束响应，不能再用全局过滤器写 JSON。
   */
  @Post('chat')
  @HttpCode(HttpStatus.OK)
  @RawHttpResponse()
  async chat(
    @CurrentUser() user: AuthUser,
    @Body() dto: AiChatDto,
    @Res() res: Response,
  ): Promise<void> {
    res.setHeader('Cache-Control', 'no-store, no-transform');
    try {
      await this.aiService.streamChat(user.id, dto, res);
    } catch (error) {
      if (res.headersSent) {
        if (!res.writableEnded) res.end();
        return;
      }
      this.applyRetryAfter(error, res);
      throw error;
    }
  }

  /** 429 的 Retry-After 必须在异常过滤器写响应体之前设置。 */
  private applyRetryAfter(error: unknown, res: Response): void {
    if (!(error instanceof AiProxyException)) return;
    const value = error.data?.retryAfterSeconds;
    if (typeof value === 'number' && Number.isFinite(value)) {
      res.setHeader('Retry-After', String(Math.ceil(value)));
    }
  }
}
