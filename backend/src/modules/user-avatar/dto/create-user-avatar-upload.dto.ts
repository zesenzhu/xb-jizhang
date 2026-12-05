import { Type } from 'class-transformer';
import { IsIn, IsInt, IsString, IsUUID, Length, Min } from 'class-validator';
import { USER_AVATAR_MIME_TYPES } from '../user-avatar.constants';

export class CreateUserAvatarUploadDto {
  @IsUUID()
  clientRequestId!: string;

  @IsString()
  @Length(1, 255)
  fileName!: string;

  @IsIn(USER_AVATAR_MIME_TYPES)
  mimeType!: (typeof USER_AVATAR_MIME_TYPES)[number];

  @Type(() => Number)
  @IsInt()
  @Min(1)
  sizeBytes!: number;
}
