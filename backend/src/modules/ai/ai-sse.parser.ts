import { AiTransportError } from './ai.errors';

/** 一个已派发的 SSE 事件；data 可能由多行 data 字段用换行拼接而成。 */
export interface SseMessage {
  event?: string;
  data: string;
  id?: string;
  retry?: number;
}

/**
 * 增量 SSE 解析器。
 *
 * 只依赖文本分片，不关心 TCP 边界；支持 CRLF、多行 data、注释、event/id/retry 和空行派发。
 * 单个事件超过上限时抛出 RESPONSE_TOO_LARGE，避免恶意上游撑爆内存。
 */
export class SseParser {
  private buffer = '';
  private dataLines: string[] = [];
  private dataBytes = 0;
  private eventName: string | undefined;
  private lastId: string | undefined;
  private retryMs: number | undefined;
  private started = false;

  constructor(private readonly maxEventBytes: number) {}

  /** 输入一个已解码文本分片，返回本次能完整派发的事件；半行留在内部缓冲。 */
  feed(text: string): SseMessage[] {
    const messages: SseMessage[] = [];
    let chunk = text;
    // 首包可能带 UTF-8 BOM；只处理一次，避免污染第一个 data 字段。
    if (!this.started && chunk.length > 0) {
      this.started = true;
      if (chunk.charCodeAt(0) === 0xfeff) chunk = chunk.slice(1);
    }
    this.buffer += chunk;

    // 以 \n 分帧并剥掉行尾 \r，这样 CRLF 被 TCP 拆成两段时也能正确处理。
    let newlineIndex = this.buffer.indexOf('\n');
    while (newlineIndex !== -1) {
      let line = this.buffer.slice(0, newlineIndex);
      this.buffer = this.buffer.slice(newlineIndex + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      const message = this.processLine(line);
      if (message) messages.push(message);
      newlineIndex = this.buffer.indexOf('\n');
    }

    // 没有换行的半行也不能无限增长，否则恶意上游可用一个超长行耗尽内存。
    if (this.buffer.length > this.maxEventBytes) {
      throw this.tooLarge();
    }
    return messages;
  }

  /** 流结束时冲刷剩余半行和未派发事件；调用方负责把 [DONE] 当作结束标记处理。 */
  end(): SseMessage[] {
    const messages: SseMessage[] = [];
    if (this.buffer.length > 0) {
      let line = this.buffer;
      this.buffer = '';
      if (line.endsWith('\r')) line = line.slice(0, -1);
      const message = this.processLine(line);
      if (message) messages.push(message);
    }
    const pending = this.dispatch();
    if (pending) messages.push(pending);
    return messages;
  }

  /** 解析单行字段；空行触发派发，注释行和未知字段忽略。 */
  private processLine(line: string): SseMessage | undefined {
    if (line === '') return this.dispatch();
    if (line.startsWith(':')) return undefined;

    const colonIndex = line.indexOf(':');
    const field = colonIndex === -1 ? line : line.slice(0, colonIndex);
    let value = colonIndex === -1 ? '' : line.slice(colonIndex + 1);
    if (value.startsWith(' ')) value = value.slice(1);

    switch (field) {
      case 'data':
        this.dataLines.push(value);
        // 多行 data 的总长度也要设上限，不能只限制单行。
        this.dataBytes += value.length;
        if (this.dataBytes > this.maxEventBytes) throw this.tooLarge();
        break;
      case 'event':
        this.eventName = value;
        break;
      case 'id':
        this.lastId = value;
        break;
      case 'retry': {
        if (/^\d+$/.test(value)) this.retryMs = Number(value);
        break;
      }
      default:
        break;
    }
    return undefined;
  }

  /** 派发已累积的事件；没有 data 字段的空行/心跳不产生消息，避免调用方空转。 */
  private dispatch(): SseMessage | undefined {
    if (this.dataLines.length === 0) {
      this.eventName = undefined;
      return undefined;
    }
    const message: SseMessage = {
      data: this.dataLines.join('\n'),
      ...(this.eventName !== undefined ? { event: this.eventName } : {}),
      ...(this.lastId !== undefined ? { id: this.lastId } : {}),
      ...(this.retryMs !== undefined ? { retry: this.retryMs } : {}),
    };
    this.dataLines = [];
    this.dataBytes = 0;
    this.eventName = undefined;
    return message;
  }

  private tooLarge(): AiTransportError {
    return new AiTransportError(
      'RESPONSE_TOO_LARGE',
      'SSE 事件超过大小限制',
    );
  }
}
