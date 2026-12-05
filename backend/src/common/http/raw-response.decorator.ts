import { SetMetadata } from '@nestjs/common';

export const RAW_HTTP_RESPONSE = 'RAW_HTTP_RESPONSE';

/** 标记直接写入 Express Response 的二进制路由，跳过统一 JSON 外壳。 */
export const RawHttpResponse = () => SetMetadata(RAW_HTTP_RESPONSE, true);
