import {
  IsEmail,
  IsOptional,
  IsString,
  Length,
  Validate,
  ValidatorConstraint,
  type ValidationArguments,
  type ValidatorConstraintInterface,
} from 'class-validator';

@ValidatorConstraint({ name: 'avatarMustNotBeProvided', async: false })
class AvatarMustNotBeProvided implements ValidatorConstraintInterface {
  validate(_value: unknown, args: ValidationArguments): boolean {
    if (_value === undefined) return true;
    return !Object.prototype.hasOwnProperty.call(args.object, args.property);
  }

  defaultMessage(): string {
    return '头像请使用头像资源接口修改';
  }
}

export class UpdateUserDto {
  @IsOptional()
  @IsString()
  @Length(1, 50)
  nickname?: string | null;

  @IsOptional()
  @IsEmail()
  email?: string | null;

  @Validate(AvatarMustNotBeProvided)
  avatar?: unknown;
}
