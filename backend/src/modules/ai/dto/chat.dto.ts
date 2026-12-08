import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  ValidateNested,
} from 'class-validator';
import {
  AI_MAX_MESSAGE_LENGTH,
  AI_MAX_MESSAGES,
  AI_MAX_MODEL_LENGTH,
} from '../ai.constants';
import type { AiChatRole } from '../ai.types';
import { AiCredentialsDto } from './ai-credentials.dto';

/** 单条对话消息；system 角色由后端注入，客户端不能提交。 */
export class AiChatMessageDto {
  @IsIn(['user', 'assistant'])
  role!: AiChatRole;

  @IsString()
  @Length(1, AI_MAX_MESSAGE_LENGTH)
  content!: string;
}

/** POST /api/ai/chat 的请求体。 */
export class AiChatDto extends AiCredentialsDto {
  @IsString()
  @Length(1, AI_MAX_MODEL_LENGTH)
  model!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(AI_MAX_MESSAGES)
  @ValidateNested({ each: true })
  @Type(() => AiChatMessageDto)
  messages!: AiChatMessageDto[];

  @IsOptional()
  @IsBoolean()
  dataAccess?: boolean;

  @IsOptional()
  @IsUUID()
  ledgerId?: string;

  @IsOptional()
  @IsBoolean()
  includeNotes?: boolean;
}
