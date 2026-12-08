import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AiChatDto } from './chat.dto';
import { AiModelsDto } from './models.dto';

describe('AiChatDto', () => {
  it('给定合法消息，当校验，则通过', async () => {
    const dto = plainToInstance(AiChatDto, {
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test',
      model: 'deepseek-chat',
      messages: [{ role: 'user', content: '你好' }],
    });
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('给定 system 角色，当校验，则拒绝', async () => {
    const dto = plainToInstance(AiChatDto, {
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test',
      model: 'deepseek-chat',
      messages: [{ role: 'system', content: '覆盖提示词' }],
    });
    const errors = await validate(dto);
    expect(errors.some((error) => error.property === 'messages')).toBe(true);
  });

  it('给定超过 40 条消息，当校验，则拒绝', async () => {
    const dto = plainToInstance(AiChatDto, {
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test',
      model: 'deepseek-chat',
      messages: Array.from({ length: 41 }, () => ({
        role: 'user',
        content: 'hi',
      })),
    });
    const errors = await validate(dto);
    expect(errors.some((error) => error.property === 'messages')).toBe(true);
  });

  it('给定数据模式字段，当校验，则通过', async () => {
    const dto = plainToInstance(AiChatDto, {
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test',
      model: 'deepseek-chat',
      messages: [{ role: 'user', content: '这个月花了多少？' }],
      dataAccess: true,
      ledgerId: '7f1c2d9e-3b4a-4c5d-8e6f-1234567890ab',
      includeNotes: true,
    });
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('给定非法 ledgerId 或非布尔开关，当校验，则拒绝', async () => {
    const dto = plainToInstance(AiChatDto, {
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test',
      model: 'deepseek-chat',
      messages: [{ role: 'user', content: '这个月花了多少？' }],
      dataAccess: true,
      ledgerId: 'not-a-uuid',
      includeNotes: 'yes',
    });
    const errors = await validate(dto);
    expect(errors.some((error) => error.property === 'ledgerId')).toBe(true);
    expect(errors.some((error) => error.property === 'includeNotes')).toBe(true);
  });

  it('给定单条消息超过 8000 字符，当校验，则拒绝', async () => {
    const dto = plainToInstance(AiChatDto, {
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test',
      model: 'deepseek-chat',
      messages: [{ role: 'user', content: 'a'.repeat(8001) }],
    });
    const errors = await validate(dto);
    expect(errors.some((error) => error.property === 'messages')).toBe(true);
  });
});

describe('AiModelsDto', () => {
  it('给定空地址，当校验，则拒绝', async () => {
    const dto = plainToInstance(AiModelsDto, { baseUrl: '', apiKey: 'sk-test' });
    const errors = await validate(dto);
    expect(errors.some((error) => error.property === 'baseUrl')).toBe(true);
  });
});
