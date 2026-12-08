import { IsString, Length } from 'class-validator';
import { AI_MAX_MODEL_LENGTH } from '../ai.constants';
import { AiCredentialsDto } from './ai-credentials.dto';

/** POST /api/ai/test 的请求体。 */
export class AiTestConnectionDto extends AiCredentialsDto {
  @IsString()
  @Length(1, AI_MAX_MODEL_LENGTH)
  model!: string;
}
