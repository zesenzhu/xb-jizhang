import { AiTransportError } from './ai.errors';
import { SseParser } from './ai-sse.parser';

describe('SseParser', () => {
  it('给定一行被 TCP 分片截断，当继续 feed，则拼接后派发完整事件', () => {
    const parser = new SseParser(1024);
    expect(parser.feed('data: {"content":"你')).toEqual([]);
    const messages = parser.feed('好"}\n\n');
    expect(messages).toHaveLength(1);
    expect(messages[0].data).toBe('{"content":"你好"}');
  });

  it('给定 CRLF 和注释行，当解析，则忽略注释并去掉行尾回车', () => {
    const parser = new SseParser(1024);
    const messages = parser.feed(': ping\r\ndata: hello\r\n\r\n');
    expect(messages).toHaveLength(1);
    expect(messages[0].data).toBe('hello');
  });

  it('给定多行 data，当解析，则用换行拼接', () => {
    const parser = new SseParser(1024);
    const messages = parser.feed('data: line1\ndata: line2\n\n');
    expect(messages[0].data).toBe('line1\nline2');
  });

  it('给定 event、id 和 retry 字段，当解析，则原样保留元数据', () => {
    const parser = new SseParser(1024);
    const messages = parser.feed(
      'event: delta\nid: 3\nretry: 1500\ndata: {"ok":true}\n\n',
    );
    expect(messages[0]).toMatchObject({
      event: 'delta',
      id: '3',
      retry: 1500,
    });
  });

  it('给定 BOM 前缀，当解析，则从首个事件中移除 BOM', () => {
    const parser = new SseParser(1024);
    const messages = parser.feed('\uFEFFdata: [DONE]\n\n');
    expect(messages[0].data).toBe('[DONE]');
  });

  it('给定流结束时仍有半行，当 end，则把剩余内容作为事件派发', () => {
    const parser = new SseParser(1024);
    parser.feed('data: tail');
    expect(parser.end()[0].data).toBe('tail');
  });

  it('给定单个事件超过上限，当解析，则抛出响应超限', () => {
    const parser = new SseParser(8);
    expect(() => parser.feed('data: 123456789')).toThrow(AiTransportError);
    try {
      parser.feed('data: 123456789');
    } catch (error) {
      expect(error).toMatchObject({ kind: 'RESPONSE_TOO_LARGE' });
    }
  });
});
