import { useEffect, useState } from 'react';

interface Catalog {
  models: string[];
  message: string;
}

// Read the catalog directly from the configured provider. Never relay a key
// to another origin on redirect, or expose it in URLs and provider errors.
async function listModels(url: URL, key: string, signal: AbortSignal): Promise<Catalog> {
  const claude = url.origin === 'https://api.anthropic.com';
  const headers = new Headers();
  if (claude) {
    headers.set('x-api-key', key);
    headers.set('anthropic-version', '2023-06-01');
    headers.set('anthropic-dangerous-direct-browser-access', 'true');
    url.searchParams.set('limit', '1000');
  } else {
    headers.set('Authorization', 'Bearer ' + key);
  }
  const response = await fetch(url, {
    headers, signal, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
  });
  if (response.status === 401 || response.status === 403) {
    return { models: [], message: '请检查密钥或列表权限，也可手填模型 ID' };
  }
  if (!response.ok) throw new Error();
  const body = await response.json();
  const rows: unknown = Array.isArray(body) ? body : body.data ?? body.models;
  if (!Array.isArray(rows)) throw new Error();
  const ids = new Set<string>();
  for (const row of rows) {
    const id = typeof row === 'string' ? row : (row as { id?: unknown } | null)?.id;
    if (typeof id === 'string' && id.trim() && id.length <= 256) ids.add(id.trim());
  }
  return {
    models: [...ids],
    message: ids.size ? `已获取 ${ids.size} 个模型，请选择对话模型` : '服务商未返回模型，请手填模型 ID',
  };
}

export function useModelDiscovery(baseUrl: string, apiKey: string) {
  const [catalog, setCatalog] = useState<Catalog>({ models: [], message: '' });
  const [attempt, setAttempt] = useState(0);
  const key = apiKey.trim();
  const base = baseUrl.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  useEffect(() => {
    if (!base || !key) {
      setCatalog({ models: [], message: '填好地址和密钥后自动获取，也可手填' });
      return;
    }
    let url: URL | undefined;
    try { url = new URL(base); } catch { /* Show the manual input hint below. */ }
    if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
      setCatalog({ models: [], message: '自动获取需要 HTTPS 服务地址，也可手填' });
      return;
    }
    url.pathname = url.pathname.replace(/\/+$/, '') + '/models';
    const controller = new AbortController();
    setCatalog({ models: [], message: '正在获取模型…' });
    const timer = window.setTimeout(async () => {
      const timeout = window.setTimeout(() => controller.abort('timeout'), 8000);
      try {
        const result = await listModels(url, key, controller.signal);
        if (!controller.signal.aborted) setCatalog(result);
      } catch {
        if (!controller.signal.aborted || controller.signal.reason === 'timeout') {
          setCatalog({ models: [], message: '无法获取列表，可重试或手填模型 ID' });
        }
      } finally {
        window.clearTimeout(timeout);
      }
    }, 800);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [base, key, attempt]);
  return { ...catalog, refresh: () => setAttempt(n => n + 1) };
}
