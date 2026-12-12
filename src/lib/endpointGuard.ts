export type ServerProvider =
  | 'gemini'
  | 'deepseek'
  | 'qwen'
  | 'youdao'
  | 'bing'
  | 'google'
  | 'custom-openai';

export const DEFAULT_PROVIDER_ENDPOINTS: Record<ServerProvider, string> = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  deepseek: 'https://api.deepseek.com',
  qwen: 'https://maas.qianwenaiapi.com/compatible-mode/v1',
  youdao: 'https://openapi.youdao.com/api',
  bing: 'https://www.bing.com/translator',
  google: 'https://translate.googleapis.com',
  'custom-openai': 'https://openrouter.ai/api/v1/chat/completions',
};

export const OFFICIAL_ENDPOINT_HOSTS: Record<ServerProvider, ReadonlySet<string>> = {
  gemini: new Set(['generativelanguage.googleapis.com']),
  deepseek: new Set(['api.deepseek.com']),
  qwen: new Set([
    'maas.qianwenaiapi.com',
    'cn-beijing.maas.qianwenaiapi.com',
    'dashscope.aliyuncs.com',
    'dashscope-intl.aliyuncs.com',
  ]),
  youdao: new Set(['openapi.youdao.com']),
  bing: new Set(['www.bing.com', 'cn.bing.com']),
  google: new Set(['translate.googleapis.com']),
  'custom-openai': new Set([
    'openrouter.ai',
    'api.siliconflow.cn',
    'api.openai.com',
    'api.groq.com',
    'api.together.xyz',
    'api.moonshot.cn',
    'ark.cn-beijing.volces.com',
    'generativelanguage.googleapis.com',
  ]),
};

/**
 * Rejects localhost, private/internal domains, cloud metadata hosts, and raw IP literals
 * so server-side proxy routes can never be redirected to internal network endpoints.
 */
export function isDisallowedServerHost(rawHostname: string): boolean {
  const host = String(rawHostname || '').trim().toLowerCase().replace(/\.$/, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata' ||
    host === 'metadata.google.internal'
  ) {
    return true;
  }
  // Reject IPv6 literals or bracketed addresses
  if (host.includes(':') || host.startsWith('[') || host.endsWith(']')) {
    return true;
  }
  // Reject IPv4 dotted literals and numeric/hex/octal IP representations
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(host) || /^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return true;
  }
  return false;
}

export function resolveSafeServerEndpoint(
  provider: ServerProvider,
  rawEndpoint: unknown,
): { ok: true; url: string } | { ok: false; error: string } {
  const input =
    typeof rawEndpoint === 'string' && rawEndpoint.trim()
      ? rawEndpoint.trim()
      : DEFAULT_PROVIDER_ENDPOINTS[provider];

  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    return { ok: false, error: '接口 URL 格式无效，请输入完整的 https:// 地址。' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: '出于安全限制，接口地址不允许内嵌用户名或密码凭据。' };
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      error:
        '出于安全限制，网页沙盒服务端仅支持 HTTPS 协议；本地 http://localhost / Ollama 网关会在导出 Chrome 扩展后由本机直连生效。',
    };
  }

  const normalizedHost = parsed.hostname.toLowerCase();
  if (isDisallowedServerHost(normalizedHost) || !OFFICIAL_ENDPOINT_HOSTS[provider].has(normalizedHost)) {
    const allowedList = Array.from(OFFICIAL_ENDPOINT_HOSTS[provider]).join(' / ');
    return {
      ok: false,
      error: `出于安全限制，网页沙盒服务端仅支持直连受信官方域名（${allowedList}）；自定义或本机代理地址会在导出 Chrome 扩展后由本机直连生效。`,
    };
  }

  if (
    provider === 'gemini' ||
    provider === 'youdao' ||
    provider === 'bing' ||
    provider === 'google'
  ) {
    parsed.search = '';
    parsed.hash = '';
    return { ok: true, url: parsed.toString().replace(/\/$/, '') };
  }

  // Normalize OpenAI-compatible base URLs so users can enter either base URL or /chat/completions
  let pathname = parsed.pathname.replace(/\/+$/, '');
  if (!pathname.endsWith('/chat/completions')) {
    if (provider === 'qwen' && (!pathname || pathname === '/')) {
      pathname = '/compatible-mode/v1/chat/completions';
    } else if (provider === 'custom-openai' && (!pathname || pathname === '/')) {
      pathname = '/v1/chat/completions';
    } else {
      pathname = `${pathname}/chat/completions`;
    }
  }
  parsed.pathname = pathname;
  parsed.search = '';
  parsed.hash = '';
  return { ok: true, url: parsed.toString() };
}
