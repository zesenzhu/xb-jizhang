import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { AuthModule } from '../auth/auth.module';
import { ObjectStorageModule } from '../attachment/object-storage/object-storage.module';
import { UserModule } from '../user/user.module';
import { UserAvatarCleanupService } from './user-avatar-cleanup.service';
import { UserAvatarController } from './user-avatar.controller';
import { UserAvatarScheduler } from './user-avatar.scheduler';
import { UserAvatarService } from './user-avatar.service';

@Module({
  imports: [AuthModule, ObjectStorageModule, UserModule, ScheduleModule, ConfigModule],
  controllers: [UserAvatarController],
  providers: [UserAvatarService, UserAvatarCleanupService, UserAvatarScheduler],
  exports: [UserAvatarService],
})
export class UserAvatarModule {}
