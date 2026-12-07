import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const schema = readFileSync(resolve(__dirname, '../../../prisma/schema.prisma'), 'utf8');

function modelFieldLine(modelName: string, fieldName: string): string | undefined {
  const modelStart = schema.indexOf(`model ${modelName} {`);
  if (modelStart < 0) return undefined;
  const modelEnd = schema.indexOf('\n}', modelStart);
  if (modelEnd < 0) return undefined;

  return schema
    .slice(modelStart, modelEnd)
    .split('\n')
    .find((line) => new RegExp(`^\\s*${fieldName}\\s+`).test(line));
}

describe('Prisma 数据库字段映射', () => {
  it.each(['CategoryIconAsset', 'UserAvatarAsset'])(
    '给定 %s 的 MIME 类型字段，当访问数据库，则映射到 snake_case 列',
    (modelName) => {
      expect(modelFieldLine(modelName, 'mimeType')).toMatch(/@map\("mime_type"\)/);
    },
  );
});
