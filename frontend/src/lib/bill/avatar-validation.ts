import type { UserAvatarMimeType } from '@/lib/api/avatar-types';

export const USER_AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const USER_AVATAR_ACCEPT = 'image/jpeg,image/png,image/webp';
export const USER_AVATAR_MIME_TYPES = new Set<UserAvatarMimeType>([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export function validateAvatarFile(file: Pick<File, 'type' | 'size'>): string | null {
  if (!USER_AVATAR_MIME_TYPES.has(file.type as UserAvatarMimeType)) {
    return '仅支持 JPEG、PNG 或 WebP 图片';
  }
  if (file.size <= 0) return '图片内容为空，无法上传';
  if (file.size > USER_AVATAR_MAX_BYTES) return '头像不能超过 2 MB';
  return null;
}

/** 前端只做居中正方形裁切，服务端仍会重新校验真实格式并生成规范版本。 */
export async function cropAvatarFile(file: Blob): Promise<Blob> {
  if (typeof document === 'undefined') throw new Error('头像裁切只能在浏览器中进行');
  const sourceUrl = URL.createObjectURL(file);
  try {
    const image = await loadImage(sourceUrl);
    const sourceSide = Math.min(image.naturalWidth, image.naturalHeight);
    const outputSide = Math.min(sourceSide, 1024);
    if (sourceSide <= 0 || outputSide <= 0) throw new Error('无法读取图片尺寸');

    const canvas = document.createElement('canvas');
    canvas.width = outputSide;
    canvas.height = outputSide;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('当前浏览器不支持图片裁切');
    const sourceX = (image.naturalWidth - sourceSide) / 2;
    const sourceY = (image.naturalHeight - sourceSide) / 2;
    context.drawImage(
      image,
      sourceX,
      sourceY,
      sourceSide,
      sourceSide,
      0,
      0,
      outputSide,
      outputSide,
    );

    const result = await canvasToBlob(canvas);
    if (result.size > USER_AVATAR_MAX_BYTES) throw new Error('裁切后的头像超过 2 MB，请选择更简单的图片');
    return result;
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}

function loadImage(sourceUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('图片无法读取，请重新选择'));
    image.src = sourceUrl;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('图片裁切失败，请重试'))),
      'image/jpeg',
      0.88,
    );
  });
}
