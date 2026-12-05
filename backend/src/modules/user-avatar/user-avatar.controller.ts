import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { RawHttpResponse } from '../../common/http/raw-response.decorator';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { AuthUser } from '../../common/auth/authenticated-request';
import { AuthGuard } from '../auth/auth.guard';
import { UserService } from '../user/user.service';
import { ActivateUserAvatarDto } from './dto/activate-user-avatar.dto';
import { CreateUserAvatarUploadDto } from './dto/create-user-avatar-upload.dto';
import { UserAvatarQueryDto } from './dto/user-avatar-query.dto';
import type { CreateUserAvatarUploadInput } from './user-avatar.types';
import { UserAvatarService } from './user-avatar.service';

@Controller()
@UseGuards(AuthGuard)
export class UserAvatarController {
  constructor(
    private readonly avatarService: UserAvatarService,
    private readonly userService: UserService,
  ) {}

  @Post('users/me/avatar-upload-sessions')
  async createUploadSession(@CurrentUser() user: AuthUser, @Body() dto: CreateUserAvatarUploadDto) {
    return this.avatarService.createUploadSession(user.id, dto as CreateUserAvatarUploadInput);
  }

  @Post('users/me/avatar-upload-sessions/:assetId/complete')
  @HttpCode(HttpStatus.OK)
  complete(@CurrentUser() user: AuthUser, @Param('assetId') assetId: string) {
    return this.avatarService.complete(user.id, assetId);
  }

  @Put('users/me/avatar')
  async activate(@CurrentUser() user: AuthUser, @Body() dto: ActivateUserAvatarDto) {
    await this.avatarService.activate(user.id, dto.assetId);
    return this.userService.getMe(user.id);
  }

  @Delete('users/me/avatar')
  @HttpCode(HttpStatus.OK)
  remove(@CurrentUser() user: AuthUser) {
    return this.avatarService.remove(user.id);
  }

  @Get('users/me/avatar')
  @RawHttpResponse()
  async getOwnImage(
    @CurrentUser() user: AuthUser,
    @Query() query: UserAvatarQueryDto,
    @Res() response: Response,
  ): Promise<void> {
    const image = await this.avatarService.getOwnImage(user.id, query.size, query.version);
    this.sendImage(response, image.contentType, image.body);
  }

  @Get('ledgers/:ledgerId/members/:userId/avatar')
  @RawHttpResponse()
  async getMemberImage(
    @CurrentUser() user: AuthUser,
    @Param('ledgerId') ledgerId: string,
    @Param('userId') targetUserId: string,
    @Query() query: UserAvatarQueryDto,
    @Res() response: Response,
  ): Promise<void> {
    const image = await this.avatarService.getMemberImage(
      user.id,
      ledgerId,
      targetUserId,
      query.size,
      query.version,
    );
    this.sendImage(response, image.contentType, image.body);
  }

  private sendImage(response: Response, contentType: string, body: Buffer): void {
    response
      .status(HttpStatus.OK)
      .set({
        'Content-Type': contentType,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      })
      .send(body);
  }
}
