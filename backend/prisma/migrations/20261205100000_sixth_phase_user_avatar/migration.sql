-- 第六期：用户头像资源。旧 user.avatar 字段保留，但新接口不再读写它。
CREATE TYPE "UserAvatarAssetStatus" AS ENUM ('PENDING', 'PROCESSING', 'READY', 'SUPERSEDED', 'DELETED');

CREATE TABLE "user_avatar_asset" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "client_request_id" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "source_object_key" TEXT NOT NULL,
    "original_object_key" TEXT NOT NULL,
    "thumbnail_object_key" TEXT NOT NULL,
    "original_name" TEXT,
    "declared_mime_type" TEXT NOT NULL,
    "declared_size_bytes" INTEGER NOT NULL,
    "mime_type" TEXT,
    "size_bytes" INTEGER,
    "thumbnail_size_bytes" INTEGER,
    "width" INTEGER,
    "height" INTEGER,
    "status" "UserAvatarAssetStatus" NOT NULL DEFAULT 'PENDING',
    "upload_expires_at" TIMESTAMP(3),
    "processing_lease_expires_at" TIMESTAMP(3),
    "orphan_expires_at" TIMESTAMP(3),
    "superseded_at" TIMESTAMP(3),
    "uploaded_at" TIMESTAMP(3),
    "deleted_at" TIMESTAMP(3),
    "purged_at" TIMESTAMP(3),
    "purge_attempts" INTEGER NOT NULL DEFAULT 0,
    "last_purge_error" TEXT,
    "last_upload_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_avatar_asset_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "user_avatar_asset_version_key" ON "user_avatar_asset"("version");
CREATE UNIQUE INDEX "user_avatar_asset_source_object_key_key" ON "user_avatar_asset"("source_object_key");
CREATE UNIQUE INDEX "user_avatar_asset_original_object_key_key" ON "user_avatar_asset"("original_object_key");
CREATE UNIQUE INDEX "user_avatar_asset_thumbnail_object_key_key" ON "user_avatar_asset"("thumbnail_object_key");
CREATE UNIQUE INDEX "user_avatar_asset_user_id_client_request_id_key" ON "user_avatar_asset"("user_id", "client_request_id");
CREATE INDEX "user_avatar_asset_user_id_status_created_at_idx" ON "user_avatar_asset"("user_id", "status", "created_at");
CREATE INDEX "user_avatar_asset_status_upload_expires_at_idx" ON "user_avatar_asset"("status", "upload_expires_at");
CREATE INDEX "user_avatar_asset_status_processing_lease_expires_at_idx" ON "user_avatar_asset"("status", "processing_lease_expires_at");
CREATE INDEX "user_avatar_asset_status_orphan_expires_at_idx" ON "user_avatar_asset"("status", "orphan_expires_at");
CREATE INDEX "user_avatar_asset_status_superseded_at_idx" ON "user_avatar_asset"("status", "superseded_at");
CREATE INDEX "user_avatar_asset_deleted_at_purged_at_idx" ON "user_avatar_asset"("deleted_at", "purged_at");

ALTER TABLE "user" ADD COLUMN "current_avatar_asset_id" TEXT;
CREATE UNIQUE INDEX "user_current_avatar_asset_id_key" ON "user"("current_avatar_asset_id");

ALTER TABLE "user_avatar_asset"
    ADD CONSTRAINT "user_avatar_asset_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "user"
    ADD CONSTRAINT "user_current_avatar_asset_id_fkey"
    FOREIGN KEY ("current_avatar_asset_id") REFERENCES "user_avatar_asset"("id") ON DELETE SET NULL ON UPDATE CASCADE;
