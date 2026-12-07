import {
  BadRequestException,
  ExecutionContext,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiExceptionFilter } from './api-exception.filter';

describe('ApiExceptionFilter', () => {
  const createHost = () => {
    const response = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    const request = { method: 'POST', path: '/api/users/me/avatar-upload-sessions' };
    const host = {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => request,
      }),
    } as unknown as ExecutionContext;
    return { request, response, host };
  };

  it('给定认证异常，当过滤响应，则返回统一认证错误结构', () => {
    const filter = new ApiExceptionFilter();
    const { response, host } = createHost();

    filter.catch(new UnauthorizedException('登录状态已失效'), host);

    expect(response.status).toHaveBeenCalledWith(401);
    expect(response.json).toHaveBeenCalledWith({
      success: false,
      code: 40101,
      message: '登录状态已失效',
      data: null,
    });
  });

  it('给定字段校验异常，当过滤响应，则保留结构化校验详情', () => {
    const filter = new ApiExceptionFilter();
    const { response, host } = createHost();

    filter.catch(new BadRequestException({ message: ['密码长度不符合要求'] }), host);

    expect(response.json).toHaveBeenCalledWith({
      success: false,
      code: 40001,
      message: '请求参数校验失败',
      data: { details: ['密码长度不符合要求'] },
    });
  });

  it('给定未处理服务器异常，当过滤响应，则只在服务端记录安全诊断信息', () => {
    const logger = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const filter = new ApiExceptionFilter();
    const { response, host } = createHost();
    const exception = Object.assign(new Error('不得写入日志或响应的敏感内容'), {
      name: 'PrismaClientKnownRequestError',
      code: 'P2021',
    });

    try {
      filter.catch(exception, host);

      expect(logger).toHaveBeenCalledWith(
        '服务器异常 POST /api/users/me/avatar-upload-sessions: PrismaClientKnownRequestError code=P2021',
        expect.any(String),
      );
      expect(logger.mock.calls[0]?.[1]).not.toContain('不得写入日志或响应的敏感内容');
      expect(response.status).toHaveBeenCalledWith(500);
      expect(response.json).toHaveBeenCalledWith({
        success: false,
        code: 50001,
        message: '服务器内部错误',
        data: null,
      });
      expect(JSON.stringify(response.json.mock.calls[0]?.[0])).not.toContain(
        '不得写入日志或响应的敏感内容',
      );
    } finally {
      logger.mockRestore();
    }
  });
});
