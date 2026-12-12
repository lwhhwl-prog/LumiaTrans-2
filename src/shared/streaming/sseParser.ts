/**
 * Lumina Translate v2.1 — Unified SSE Stream Parser with Reasoning/Thinking Block Stripping
 * Supports OpenAI-compatible (DeepSeek / Qwen / custom-openai) and Gemini SSE streams.
 */

export type SseDialect = 'openai' | 'gemini';

export interface SseParseResult {
  fullText: string;
  chunkCount: number;
}

/**
 * Stateful inline `<think>...</think>` filter that gracefully handles tags split across chunks.
 */
export class ThinkBlockStripper {
  private inThink = false;
  private carry = '';

  push(chunk: string): string {
    if (!chunk) return '';
    let input = this.carry + chunk;
    this.carry = '';
    let output = '';

    while (input.length > 0) {
      if (this.inThink) {
        const closeIdx = input.indexOf('</think>');
        if (closeIdx !== -1) {
          this.inThink = false;
          input = input.slice(closeIdx + 8);
          continue;
        }
        // Keep up to 7 trailing chars in case "</think>" is split across chunks
        if (input.length > 7) {
          this.carry = input.slice(-7);
        } else {
          this.carry = input;
        }
        break;
      } else {
        const openIdx = input.indexOf('<think>');
        if (openIdx !== -1) {
          output += input.slice(0, openIdx);
          this.inThink = true;
          input = input.slice(openIdx + 7);
          continue;
        }
        // Check if tail might be partial "<think>" prefix
        let holdLen = 0;
        const openTag = '<think>';
        const maxCheck = Math.min(openTag.length - 1, input.length);
        for (let k = maxCheck; k >= 1; k--) {
          if (input.endsWith(openTag.slice(0, k))) {
            holdLen = k;
            break;
          }
        }
        if (holdLen > 0) {
          output += input.slice(0, input.length - holdLen);
          this.carry = input.slice(input.length - holdLen);
        } else {
          output += input;
        }
        break;
      }
    }

    return output;
  }

  flush(): string {
    if (this.inThink) {
      this.carry = '';
      return '';
    }
    const rem = this.carry;
    this.carry = '';
    return rem;
  }
}

/**
 * Extract clean text delta from a single SSE `data:` JSON payload, ignoring
 * reasoning_content / reasoning / Gemini thought parts.
 */
export function extractSsePayloadDelta(rawJson: string, dialect: SseDialect): string {
  const trimmed = rawJson.trim();
  if (!trimmed || trimmed === '[DONE]') return '';

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return '';
  }

  if (dialect === 'gemini') {
    const candidates = parsed.candidates as Array<{
      content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    }> | undefined;
    const parts = candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return '';
    return parts
      .filter((p) => p && typeof p.text === 'string' && !p.thought)
      .map((p) => p.text)
      .join('');
  }

  // OpenAI-compatible dialect (DeepSeek, Qwen, custom-openai)
  const choices = parsed.choices as Array<{
    delta?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown };
    message?: { content?: unknown };
    text?: unknown;
  }> | undefined;
  const first = choices?.[0];
  if (!first) return '';

  const content = first.delta?.content ?? first.message?.content ?? first.text;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : ''))
      .join('');
  }
  return '';
}

/**
 * Read a Fetch `Response` or `Response.body` ReadableStream of SSE events and emit clean translation deltas.
 */
export async function consumeSseResponseStream(
  bodyOrResponse: ReadableStream<Uint8Array> | Response,
  dialect: SseDialect,
  onDelta: (delta: string, accumulated: string) => void,
  signal?: AbortSignal,
): Promise<SseParseResult> {
  const body =
    bodyOrResponse && typeof (bodyOrResponse as Response).body !== 'undefined' && typeof (bodyOrResponse as ReadableStream<Uint8Array>).getReader !== 'function'
      ? (bodyOrResponse as Response).body
      : (bodyOrResponse as ReadableStream<Uint8Array>);
  if (!body) {
    return { fullText: '', chunkCount: 0 };
  }
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  const thinkStripper = new ThinkBlockStripper();

  let buffer = '';
  let accumulated = '';
  let chunkCount = 0;
  let leadingTrimmed = false;

  const emitClean = (rawDelta: string) => {
    if (!rawDelta) return;
    let clean = thinkStripper.push(rawDelta);
    if (!leadingTrimmed && clean) {
      clean = clean.replace(/^\s+/, '');
      if (clean) leadingTrimmed = true;
    }
    if (!clean) return;
    accumulated += clean;
    chunkCount += 1;
    onDelta(clean, accumulated);
  };

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(':')) return;
    if (trimmed.startsWith('data:')) {
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') return;
      const delta = extractSsePayloadDelta(payload, dialect);
      emitClean(delta);
    }
  };

  try {
    while (true) {
      if (signal?.aborted) {
        throw new DOMException('Stream aborted', 'AbortError');
      }
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        processLine(line);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const line of buffer.split(/\r?\n/)) {
        processLine(line);
      }
    }
    const tail = thinkStripper.flush();
    if (tail) {
      const cleanTail = leadingTrimmed ? tail : tail.replace(/^\s+/, '');
      if (cleanTail) {
        accumulated += cleanTail;
        chunkCount += 1;
        onDelta(cleanTail, accumulated);
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }

  return {
    fullText: accumulated.trim(),
    chunkCount,
  };
}
