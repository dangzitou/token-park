import { afterEach, describe, expect, it, vi } from 'vitest';
import { ByokChat } from '../src/drivers.js';

describe('BYOK chat requests', () => {
  const options = { temperature: 0.4, shortLimit: 512, limit: 2048, messages: [{ role: 'user', content: 'test' }] };
  const model = 'custom/provider/model-with-a-long-identifier-that-exceeds-the-public-label';
  afterEach(() => { vi.restoreAllMocks(); });

  it.each([
    ['api.openai.com', { max_completion_tokens: 2048 }],
    ['api.anthropic.com', { max_tokens: 2048 }],
    ['api.moonshot.cn', { max_tokens: 2048 }],
    ['api.stepfun.com', { temperature: 0.4, max_tokens: 512, thinking: { type: 'disabled' } }],
  ] as const)('sends the full ID and compatible parameters for %s', async (host, settings) => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'));
    const client = new ByokChat(`https://${host}/v1/`, model, async (u) => u);
    await client.send('test', new AbortController().signal, options);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(`https://${host}/v1/chat/completions`);
    expect(init?.redirect).toBe('error');
    expect(JSON.parse(String(init?.body))).toEqual({ model, messages: options.messages, ...settings });
  });

  it('remembers the compatibility fallback for custom endpoints', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('', { status: 422 })).mockResolvedValue(new Response('{}'));
    const url = 'https://example.com/v1/chat/completions';
    const client = new ByokChat(url, model, async (u) => u);
    for (let i = 0; i < 2; i++) await client.send('test', new AbortController().signal, options);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch.mock.calls[2][0]).toBe(url);
    expect(JSON.parse(String(fetch.mock.calls[2][1]?.body))).not.toHaveProperty('thinking');
  });
});
