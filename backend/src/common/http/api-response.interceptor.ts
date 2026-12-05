import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { map, Observable } from 'rxjs';
import { RAW_HTTP_RESPONSE } from './raw-response.decorator';

export interface ApiSuccessResponse<T> {
  success: true;
  code: 0;
  message: string;
  data: T;
}

@Injectable()
export class ApiResponseInterceptor<T> implements NestInterceptor<T, ApiSuccessResponse<T>> {
  intercept(context: ExecutionContext, next: CallHandler<T>): Observable<ApiSuccessResponse<T>> {
    const handler = typeof context.getHandler === 'function' ? context.getHandler() : undefined;
    if (handler && Reflect.getMetadata(RAW_HTTP_RESPONSE, handler) === true) {
      return next.handle() as Observable<ApiSuccessResponse<T>>;
    }
    return next.handle().pipe(
      map((data) => ({
        success: true as const,
        code: 0 as const,
        message: '操作成功',
        data,
      })),
    );
  }
}
