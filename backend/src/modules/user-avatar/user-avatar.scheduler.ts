import { Injectable } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { USER_AVATAR_CLEANUP_INTERVAL_MS } from './user-avatar.constants';
import { UserAvatarCleanupService } from './user-avatar-cleanup.service';

@Injectable()
export class UserAvatarScheduler {
  constructor(private readonly cleanup: UserAvatarCleanupService) {}

  @Interval(USER_AVATAR_CLEANUP_INTERVAL_MS)
  async tick(): Promise<void> {
    await this.cleanup.cleanupOnce();
  }
}
