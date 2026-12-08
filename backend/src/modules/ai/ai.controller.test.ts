import type { Response } from 'express';
import { AI_ERROR_CODES } from './ai.constants';
import { createAiError } from './ai.errors';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import type { AiChatDto } from './dto/chat.dto';
import type { AiModelsDto } from './dto/models.dto';

interface FakeResponse {
  headersSent: boolean;
  writableEnded: boolean;
  setHeader: jest.Mock;
  end: jest.Mock;
}

function createResponse(): FakeResponse {
  return {
    headersSent: false,
    writableEnded: false,
    setHeader: jest.fn(),
    end: jest.fn(() => {
      // 模拟 Express 结束响应。
    }),
  };
}

function createController() {
  const service = {
    listModels: jest.fn(),
    testConnection: jest.fn(),
    streamChat: jest.fn(),
  } as unknown as AiService;
  return { controller: new AiController(service), service };
}

describe('AiController', () => {
  it('给定模型列表成功，当调用，则传入当前用户并设置不缓存', async () => {
    const { controller, service } = createController();
    const dto = {
      baseUrl: 'https://api.example.com',
      apiKey: 'sk-secret',
    } as AiModelsDto;
    (service.listModels as jest.Mock).mockResolvedValue({
      baseUrl: 'https://api.example.com/v1',
      models: ['a'],
    });
    const res = createResponse();

    await expect(
      controller.models({ id: 'user-1' }, dto, res as unknown as Response),
    ).resolves.toEqual({
      baseUrl: 'https://api.example.com/v1',
      models: ['a'],
    });
    expect(service.listModels).toHaveBeenCalledWith('user-1', dto);
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
  });

  it('给定服务限流，当调用模型列表，则设置 Retry-After 后继续抛出', async () => {
    const { controller, service } = createController();
    const dto = {
      baseUrl: 'https://api.example.com',
      apiKey: 'sk-secret',
    } as AiModelsDto;
    const error = createAiError(AI_ERROR_CODES.RATE_LIMITED, {
      data: { retryAfterSeconds: 12 },
    });
    (service.listModels as jest.Mock).mockRejectedValue(error);
    const res = createResponse();

    await expect(
      controller.models({ id: 'user-1' }, dto, res as unknown as Response),
    ).rejects.toBe(error);
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '12');
  });

  it('给定流式对话，当调用，则把响应对象交给服务', async () => {
    const { controller, service } = createController();
    const dto = {
      baseUrl: 'https://api.example.com',
      apiKey: 'sk-secret',
      model: 'deepseek-chat',
      messages: [{ role: 'user', content: '你好' }],
    } as AiChatDto;
    (service.streamChat as jest.Mock).mockResolvedValue(undefined);
    const res = createResponse();

    await controller.chat({ id: 'user-1' }, dto, res as unknown as Response);

    expect(service.streamChat).toHaveBeenCalledWith(
      'user-1',
      dto,
      res as unknown as Response,
    );
    expect(res.setHeader).toHaveBeenCalledWith(
      'Cache-Control',
      'no-store, no-transform',
    );
  });

  it('给定流式对话已写响应头后失败，当调用，则结束响应且不重复抛错', async () => {
    const { controller, service } = createController();
    const dto = {
      baseUrl: 'https://api.example.com',
      apiKey: 'sk-secret',
      model: 'deepseek-chat',
      messages: [{ role: 'user', content: '你好' }],
    } as AiChatDto;
    const res = createResponse();
    res.headersSent = true;
    (service.streamChat as jest.Mock).mockRejectedValue(new Error('boom'));

    await expect(
      controller.chat({ id: 'user-1' }, dto, res as unknown as Response),
    ).resolves.toBeUndefined();
    expect(res.end).toHaveBeenCalled();
  });
});
