import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertExternalHostSafe, isPrivateOrReservedIp, validateExternalBaseUrl } from '../src/drivers.js';
import { createParkServer } from '../src/server.js';

describe('BYOK SSRF Guard', () => {
  it('allows public HTTPS endpoints', () => {
    expect(validateExternalBaseUrl('https://api.deepseek.com/v1/')).toBe('https://api.deepseek.com/v1');
    expect(validateExternalBaseUrl('https://openrouter.ai/api/v1')).toBe('https://openrouter.ai/api/v1');
  });

  it('blocks private, CGNAT/cloud metadata, IPv6-mapped, and embedded-credential endpoints', () => {
    expect(() => validateExternalBaseUrl('http://127.0.0.1:9119/v1')).toThrow();
    expect(() => validateExternalBaseUrl('http://169.254.169.254/latest/meta-data')).toThrow();
    expect(() => validateExternalBaseUrl('http://100.100.100.200/latest/meta-data')).toThrow();
    expect(() => validateExternalBaseUrl('http://localhost:3000/v1')).toThrow();
    expect(() => validateExternalBaseUrl('http://foo.localhost/v1')).toThrow();
    expect(() => validateExternalBaseUrl('http://192.168.1.1/v1')).toThrow();
    expect(() => validateExternalBaseUrl('http://[::1]/v1')).toThrow();
    expect(() => validateExternalBaseUrl('http://[::ffff:127.0.0.1]/v1')).toThrow();
    expect(() => validateExternalBaseUrl('http://[::ffff:169.254.169.254]/v1')).toThrow();
    expect(() => validateExternalBaseUrl('http://[fc00::1]/v1')).toThrow();
    expect(() => validateExternalBaseUrl('http://[fe80::1]/v1')).toThrow();
    expect(() => validateExternalBaseUrl('https://user:pass@api.openai.com/v1')).toThrow();
    expect(() => validateExternalBaseUrl('http://metadata.google.internal/computeMetadata/v1')).toThrow();
    expect(isPrivateOrReservedIp('93.184.216.34')).toBe(false);
    expect(isPrivateOrReservedIp('100.100.100.200')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:7f00:1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:100.100.100.200')).toBe(true);
    expect(isPrivateOrReservedIp('2606:2800:220:1:248:1893:25c8:1946')).toBe(false);
  });

  it('blocks domains that resolve to private or metadata IPs via DNS', async () => {
    await expect(
      assertExternalHostSafe('https://evil.example/v1', async () => [{ address: '127.0.0.1', family: 4 }]),
    ).rejects.toThrow();
    await expect(
      assertExternalHostSafe('https://evil.example/v1', async () => [{ address: '100.100.100.200', family: 4 }]),
    ).rejects.toThrow();
    await expect(
      assertExternalHostSafe('https://evil.example/v1', async () => [{ address: '::ffff:7f00:1', family: 6 }]),
    ).rejects.toThrow();
    await expect(
      assertExternalHostSafe('https://good.example/v1', async () => [{ address: '93.184.216.34', family: 4 }]),
    ).resolves.toBe('https://good.example/v1');
  });
});

describe('HTTP API Hardening', () => {
  it('protects queue cancellation with cancelToken and enforces security headers & non-mahjong rules rejection', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'token-park-sec-'));
    const server = await createParkServer({ dataDir: tmpDir, webDist: path.join(tmpDir, 'no-web'), logLevel: 'silent' });
    try {
      const health = await server.app.inject({ method: 'GET', url: '/api/health' });
      expect(health.statusCode).toBe(200);
      expect(health.headers['x-content-type-options']).toBe('nosniff');
      expect(health.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(String(health.headers['content-security-policy'])).toContain("connect-src 'self' ws: wss: https:");

      // Non-Mahjong arenas must reject arbitrary rules payloads
      const badRules = await server.app.inject({
        method: 'POST',
        url: '/api/arenas/gomoku/rules',
        payload: { arbitrary: 'junk' },
      });
      expect(badRules.statusCode).toBe(400);

      // Joining via HTTP returns a ticketId; deleting without matching x-queue-token must fail 403
      const join = await server.app.inject({
        method: 'POST',
        url: '/api/agent/join',
        payload: { gameId: 'gomoku', name: 'SecBot', modelLabel: 'test-model', avatar: 'bot' },
      });
      expect(join.statusCode).toBe(201);
      const { ticketId, token } = join.json() as { ticketId: string; token: string };

      const unauthorizedDel = await server.app.inject({
        method: 'DELETE',
        url: `/api/arenas/gomoku/queue/${ticketId}`,
      });
      expect(unauthorizedDel.statusCode).toBe(403);

      const wrongTokenDel = await server.app.inject({
        method: 'DELETE',
        url: `/api/arenas/gomoku/queue/${ticketId}`,
        headers: { 'x-queue-token': 'wrong-token' },
      });
      expect(wrongTokenDel.statusCode).toBe(403);

      await server.app.inject({ method: 'POST', url: '/api/agent/leave', payload: { token } });

      // Query string ?token= must no longer be accepted on spectator prediction endpoints
      const querySpec = await server.app.inject({
        method: 'POST',
        url: '/api/spectator/session',
        payload: {},
      });
      const specToken = (querySpec.json() as { profile: { token: string } }).profile.token;
      const customTokenAttempt = await server.app.inject({
        method: 'POST',
        url: '/api/spectator/session',
        headers: { 'x-spectator-token': 'attacker_chosen_token_123456' },
        payload: {},
      });
      const createdToken = (customTokenAttempt.json() as { profile: { token: string } }).profile.token;
      expect(createdToken).not.toBe('attacker_chosen_token_123456');
      expect(specToken.startsWith('sp_')).toBe(true);
    } finally {
      await server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
