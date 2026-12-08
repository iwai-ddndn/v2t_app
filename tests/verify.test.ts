import { afterEach, describe, expect, test, vi } from 'vitest';
import { verifyOpenAiKey, verifyRelaySecret } from '@/lib/verify';

const reply = (status: number, body: unknown = {}) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
afterEach(() => vi.unstubAllGlobals());

describe('保存する前にキーを確かめる', () => {
  test('OpenAI: 使えるキーは ok、モデル一覧を Bearer で聞く', async () => {
    const f = reply(200, { data: [] }); vi.stubGlobal('fetch', f);
    expect((await verifyOpenAiKey('sk-good')).status).toBe('ok');
    expect(f).toHaveBeenCalledWith('https://api.openai.com/v1/models', { headers: { Authorization: 'Bearer sk-good' } });
  });
  test('OpenAI: 401 は保存しない', async () => {
    vi.stubGlobal('fetch', reply(401));
    expect(await verifyOpenAiKey('sk-old')).toMatchObject({ status: 'invalid' });
  });
  test('OpenAI: 残高不足やつながらないときは、保存して注意を出す', async () => {
    vi.stubGlobal('fetch', reply(429));
    expect((await verifyOpenAiKey('sk-x')).status).toBe('warn');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    expect((await verifyOpenAiKey('sk-x')).status).toBe('warn');
  });
  test('空欄はそのまま保存できる', async () => {
    expect((await verifyOpenAiKey('')).status).toBe('ok');
    expect((await verifyRelaySecret('https://r.example', '')).status).toBe('ok');
  });
  test('合言葉: 違えば保存しない。合えば書き込み先を出す', async () => {
    vi.stubGlobal('fetch', reply(401, { error: '合言葉が違います' }));
    expect((await verifyRelaySecret('https://r.example', 'bad')).status).toBe('invalid');
    vi.stubGlobal('fetch', reply(200, { ok: true, database: '議事録' }));
    expect(await verifyRelaySecret('https://r.example/', 'good')).toEqual({ status: 'ok', message: 'つながりました(書き込み先「議事録」)' });
  });
  test('合言葉: 中継の URL が空なら確かめずに保存する', async () => {
    expect((await verifyRelaySecret('', 'x')).status).toBe('warn');
  });
});
