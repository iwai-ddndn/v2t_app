import type { CSSProperties } from 'react';

/**
 * API キーなどの入力欄の属性。type="password" にすると、ブラウザやパスワード管理アプリが
 * 保存済みのパスワード(このページを開くパスワードなど)を自動で入れてしまうため、
 * 文字の欄にして見た目だけ伏せ字にする
 */
export function secretInputProps(show = false) {
  return {
    type: 'text',
    autoComplete: 'off',
    autoCapitalize: 'off',
    autoCorrect: 'off',
    spellCheck: false,
    'data-1p-ignore': true,
    'data-lpignore': 'true',
    'data-bwignore': 'true',
    'data-form-type': 'other',
    style: show ? undefined : ({ WebkitTextSecurity: 'disc' } as CSSProperties),
  } as const;
}
