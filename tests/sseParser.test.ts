import { describe, it, expect } from 'vitest';
import {
  ThinkBlockStripper,
  extractSsePayloadDelta,
  consumeSseResponseStream,
} from '../src/shared/streaming/sseParser';

describe('SSE Stream Parser & Think-Block Stripper', () => {
  it('strips inline <think>...</think> even when tags are split across arbitrary chunk boundaries', () => {
    const stripper = new ThinkBlockStripper();
    const chunks = ['<thi', 'nk>internal chain', ' of thought</th', 'ink>最终译文', '结果'];
    let out = '';
    for (const c of chunks) {
      out += stripper.push(c);
    }
    out += stripper.flush();
    expect(out).toBe('最终译文结果');
  });

  it('ignores reasoning_content in OpenAI dialect and thought parts in Gemini dialect', () => {
    const reasoningFrame = JSON.stringify({
      choices: [{ delta: { reasoning_content: 'let me think...', content: null } }],
    });
    const contentFrame = JSON.stringify({
      choices: [{ delta: { content: '你好世界' } }],
    });
    expect(extractSsePayloadDelta(reasoningFrame, 'openai')).toBe('');
    expect(extractSsePayloadDelta(contentFrame, 'openai')).toBe('你好世界');

    const geminiFrame = JSON.stringify({
      candidates: [
        {
          content: {
            parts: [
              { text: 'hidden thought', thought: true },
              { text: 'Hello World' },
            ],
          },
        },
      ],
    });
    expect(extractSsePayloadDelta(geminiFrame, 'gemini')).toBe('Hello World');
  });

  it('consumes a multi-chunk OpenAI SSE ReadableStream cleanly with incremental callbacks', async () => {
    const sseLines = [
      'data: {"choices":[{"delta":{"reasoning_content":"draft"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"<think>plan</think>清"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"晰翻译"}}]}\n\n',
      'data: [DONE]\n\n',
    ];
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const line of sseLines) {
          controller.enqueue(encoder.encode(line));
        }
        controller.close();
      },
    });
    const fakeResponse = new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });

    const deltas: string[] = [];
    const result = await consumeSseResponseStream(fakeResponse, 'openai', (d) => deltas.push(d));
    expect(result.fullText).toBe('清晰翻译');
    expect(deltas.join('')).toBe('清晰翻译');
    expect(result.chunkCount).toBe(2);
  });
});
