import {
  BadGatewayException,
  GatewayTimeoutException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';

export type Agent =
  | 'NVC'
  | 'NVC_V2'
  | 'SARAH_COMFORT'
  | 'DAILY_SUMMARY'
  | 'DAILY_SUMMARY_V2'
  | 'DEEP_ANALYSIS'
  | 'DEEP_CBT'
  | 'DEEP_ACT'
  | 'DEEP_DBT'
  | 'DEEP_BA';

function checkEvent(event: any) {
  const code = event.content?.message_end?.code ?? event.error?.code ?? event.code;
  if (event.type === 'error' || event.error || (code && String(code) !== '0')) throw Error();
}

// Finish on message_end even if the provider keeps its connection open.
async function readAnswer(response: Response): Promise<string> {
  if (!response.ok || !response.body) throw Error();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let size = 0;
  let answer = '';
  let streaming = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      size += value?.byteLength ?? 0;
      if (size > 512 * 1024) throw Error();
      buffer += decoder.decode(value, { stream: !done });
      if (!streaming && buffer.trimStart().startsWith('{')) {
        if (done) return buffer;
        continue;
      }
      const lines = buffer.split('\n');
      buffer = done ? '' : lines.pop()!;
      for (const line of lines) {
        const text = line.trim();
        if (!text.startsWith('data:')) continue;
        streaming = true;
        const data = text.slice(5).trim();
        if (!data) continue;
        if (data === '[DONE]') return answer;
        const event = JSON.parse(data);
        checkEvent(event);
        if (event.type === 'message_end') return answer;
        if (event.type === 'answer') {
          const part = event.content?.answer ?? event.content?.text ?? event.content;
          if (typeof part === 'string') answer += part;
        }
      }
      if (done) throw Error();
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

function parseObject(text: string) {
  const data = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  checkEvent(data);
  return data;
}

@Injectable()
export class CozeClient {
  constructor(private readonly config: ConfigService) {}

  async run<T>(agent: Agent, prompt: string, normalize: (data: any) => T): Promise<T> {
    const get = (key: string) => this.config.get<string>('COZE_' + agent + '_' + key)?.trim();
    const base = get('BASE_URL');
    const token = get('API_TOKEN');
    const project = get('PROJECT_ID');
    if (
      !base ||
      !/^https:\/\/[a-z0-9-]+\.coze\.site(\/stream_run)?\/?$/i.test(base) ||
      !token ||
      !project ||
      !/^[1-9]\d{0,19}$/.test(project)
    ) {
      throw new ServiceUnavailableException({ code: 'AI_UNAVAILABLE', message: '智能体尚未配置' });
    }

    const signal = AbortSignal.timeout(28_000);
    try {
      const payload = JSON.stringify({
        content: { query: { prompt: [{ type: 'text', content: { text: prompt } }] } },
        type: 'query',
        session_id: randomUUID().replaceAll('-', ''),
      });
      // Keep the validated decimal literal intact. Coze IDs can exceed MAX_SAFE_INTEGER.
      const body = payload.slice(0, -1) + ',"project_id":' + project + '}';
      const send = () =>
        fetch(new URL('/stream_run', base), {
          method: 'POST',
          redirect: 'error',
          signal,
          body,
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        });
      // Retry only before a connection was established, within the original deadline.
      const response = await send().catch((error) => {
        if (signal.aborted || error?.cause?.code !== 'UND_ERR_CONNECT_TIMEOUT') throw error;
        return send();
      });
      const answer = (await readAnswer(response)).trim();
      if (!answer) throw Error();
      const data = parseObject(answer);
      const content = data.choices?.[0]?.message?.content;
      return normalize(typeof content === 'string' ? parseObject(content) : (content ?? data));
    } catch {
      if (signal.aborted) throw new GatewayTimeoutException({ code: 'AI_TIMEOUT', message: '分析超时' });
      throw new BadGatewayException({ code: 'AI_UPSTREAM', message: '智能体响应异常' });
    }
  }
}
