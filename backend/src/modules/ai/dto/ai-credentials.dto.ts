import { IsString, Length } from 'class-validator';
import {
  AI_MAX_API_KEY_LENGTH,
  AI_MAX_BASE_URL_LENGTH,
} from '../ai.constants';

/** 模型列表和测试连接共用的凭证字段；实际归一化和校验在 Service 中完成。 */
export class AiCredentialsDto {
  @IsString()
  @Length(1, AI_MAX_BASE_URL_LENGTH)
  baseUrl!: string;

  @IsString()
  @Length(1, AI_MAX_API_KEY_LENGTH)
  apiKey!: string;
}
