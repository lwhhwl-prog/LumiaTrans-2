import { describe, expect, it } from 'vitest';
import { isDisallowedServerHost, resolveSafeServerEndpoint } from '../src/lib/endpointGuard';

describe('endpointGuard server outbound request validation', () => {
  it('blocks loopback, private IP literals, IPv6 literals, and cloud metadata hosts', () => {
    const blockedHosts = [
      'localhost',
      'sub.localhost',
      '127.0.0.1',
      '10.0.0.1',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '0.0.0.0',
      '2130706433',
      '0x7f000001',
      '[::1]',
      '::1',
      'metadata.google.internal',
      'service.internal',
      'printer.local',
    ];
    for (const host of blockedHosts) {
      expect(isDisallowedServerHost(host), `expected ${host} to be disallowed`).toBe(true);
    }
  });

  it('rejects untrusted hosts, local HTTP, embedded credentials, and non-HTTPS schemes for custom-openai', () => {
    const unsafeUrls = [
      'http://localhost:11434/v1/chat/completions',
      'http://127.0.0.1:8080/v1/chat/completions',
      'https://169.254.169.254/latest/meta-data/',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://attacker.example.com/v1/chat/completions',
      'https://user:pass@openrouter.ai/api/v1/chat/completions',
      'http://openrouter.ai/api/v1/chat/completions',
      'file:///etc/passwd',
      'not-a-valid-url',
    ];
    for (const url of unsafeUrls) {
      const res = resolveSafeServerEndpoint('custom-openai', url);
      expect(res.ok, `expected ${url} to be rejected`).toBe(false);
    }
  });

  it('allows trusted HTTPS official and OpenAI-compatible gateways and normalizes chat paths', () => {
    const openRouter = resolveSafeServerEndpoint('custom-openai', 'https://openrouter.ai/api/v1');
    expect(openRouter).toEqual({ ok: true, url: 'https://openrouter.ai/api/v1/chat/completions' });

    const siliconFlow = resolveSafeServerEndpoint('custom-openai', 'https://api.siliconflow.cn/v1/chat/completions?foo=bar');
    expect(siliconFlow).toEqual({ ok: true, url: 'https://api.siliconflow.cn/v1/chat/completions' });

    const deepseek = resolveSafeServerEndpoint('deepseek', 'https://api.deepseek.com');
    expect(deepseek).toEqual({ ok: true, url: 'https://api.deepseek.com/chat/completions' });

    const qwen = resolveSafeServerEndpoint('qwen', 'https://dashscope.aliyuncs.com');
    expect(qwen).toEqual({ ok: true, url: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions' });
  });

  it('rejects cross-provider host confusion', () => {
    expect(resolveSafeServerEndpoint('deepseek', 'https://openrouter.ai/api/v1').ok).toBe(false);
    expect(resolveSafeServerEndpoint('gemini', 'https://api.deepseek.com').ok).toBe(false);
  });
});
