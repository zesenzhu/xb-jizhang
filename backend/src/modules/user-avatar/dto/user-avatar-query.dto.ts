import { IsIn, IsOptional, IsUUID } from 'class-validator';

export class UserAvatarQueryDto {
  @IsOptional()
  @IsIn(['thumbnail', 'original'])
  size: 'thumbnail' | 'original' = 'thumbnail';

  @IsUUID()
  version!: string;
}
