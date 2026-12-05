import { IsUUID } from 'class-validator';

export class ActivateUserAvatarDto {
  @IsUUID()
  assetId!: string;
}
