import { CallHandler, ExecutionContext } from '@nestjs/common';
import { firstValueFrom, of } from 'rxjs';
import { ApiResponseInterceptor } from './api-response.interceptor';
import { RAW_HTTP_RESPONSE } from './raw-response.decorator';

describe('ApiResponseInterceptor', () => {
  it('给定 Controller 返回业务数据，当响应完成，则统一包装成功响应', async () => {
    const interceptor = new ApiResponseInterceptor<unknown>();
    const context = {} as ExecutionContext;
    const next = { handle: () => of({ id: 'user-1' }) } as CallHandler;

    const response = await firstValueFrom(interceptor.intercept(context, next));

    expect(response).toEqual({
      success: true,
      code: 0,
      message: '操作成功',
      data: { id: 'user-1' },
    });
  });

  it('给定二进制 Controller 标记原始响应，当响应完成，则不套统一 JSON 外壳', async () => {
    const interceptor = new ApiResponseInterceptor<Buffer>();
    const handler = () => undefined;
    Reflect.defineMetadata(RAW_HTTP_RESPONSE, true, handler);
    const context = {
      getHandler: () => handler,
    } as unknown as ExecutionContext;
    const body = Buffer.from('image');
    const next = { handle: () => of(body) } as CallHandler;

    const response = await firstValueFrom(interceptor.intercept(context, next));

    expect(response).toBe(body);
  });
});
