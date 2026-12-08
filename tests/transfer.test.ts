import { describe, expect, test } from 'vitest';
import { renderSVG } from 'uqr';
import { DEFAULT_SETTINGS } from '@/store/settings';
import { TRANSFER_TTL_MS, completeTransfer, extractCode, makeTransferCode, pickTransferable, readTransferCode, transferUrl } from '@/lib/transfer';

const key = (n: number) => btoa(String.fromCharCode(...new Uint8Array(32).fill(n)));
const settings = {
  ...DEFAULT_SETTINGS,
  openaiKey: 'sk-test-' + 'x'.repeat(156), notionRelayUrl: 'https://v2t-notion.example.workers.dev', notionRelaySecret: 'y'.repeat(44),
  inputSource: 'pc' as const, fontSize: 30, theme: 'dark' as const, glossary: '岩井, octo',
};

describe('設定を別の端末へ移す', () => {
  test('同じ鍵なら元の設定に戻る。端末ごとの設定は移さない', async () => {
    const code = await makeTransferCode(pickTransferable(settings), key(1), 1000);
    const got = await readTransferCode(code, key(1), 2000);
    expect(got.openaiKey).toBe(settings.openaiKey);
    expect(got.notionRelaySecret).toBe(settings.notionRelaySecret);
    expect(got.glossary).toBe('岩井, octo');
    expect(got).not.toHaveProperty('inputSource');
    expect(got).not.toHaveProperty('fontSize');
    expect(got).not.toHaveProperty('theme');
    expect(got).not.toHaveProperty('onboarded');
    // 既定値のままの項目は入れず、受け取る側で既定値に戻す
    expect(got).not.toHaveProperty('summaryModel');
    const full = completeTransfer(got);
    expect(full.summaryModel).toBe(DEFAULT_SETTINGS.summaryModel);
    expect(full.notionAuto).toBe(true);
  });

  test('鍵が違う(版が違う)と読めない', async () => {
    const code = await makeTransferCode(pickTransferable(settings), key(1), 1000);
    await expect(readTransferCode(code, key(2), 2000)).rejects.toThrow('版が違う');
  });

  test('10分を過ぎると読めない', async () => {
    const code = await makeTransferCode(pickTransferable(settings), key(1), 1000);
    await expect(readTransferCode(code, key(1), 1000 + TRANSFER_TTL_MS + 1)).rejects.toThrow('有効期限');
  });

  test('壊れたコードは読めない', async () => {
    await expect(readTransferCode('abc', key(1))).rejects.toThrow('読み取れません');
  });

  test('リンクからもコードそのものからも取り出せる。QR に収まる', async () => {
    const code = await makeTransferCode(pickTransferable(settings), key(1));
    const url = transferUrl(code, 'https://iwai-ddndn.github.io/v2t_app/#/settings');
    expect(url).toBe(`https://iwai-ddndn.github.io/v2t_app/#/import/${code}`);
    expect(extractCode(url)).toBe(code);
    expect(extractCode(` ${code} `)).toBe(code);
    expect(renderSVG(url, { ecc: 'L' })).toContain('<svg');
  });
});
