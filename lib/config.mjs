import { fail } from './paper-core.mjs';

export function validateConfig(input, current) {
  const model = String(input.model ?? current.model).trim();
  const key = typeof input.apiKey === 'string' && input.apiKey.trim() ? input.apiKey.trim() : current.apiKey;
  let url;
  try { url = new URL(input.baseUrl ?? current.baseUrl); } catch { throw fail('Enter a valid model API base URL.'); }
  if (url.username || url.password || url.search || url.hash || !['https:', 'http:'].includes(url.protocol)) throw fail('Use a plain HTTP(S) API base URL without credentials, query, or fragment.');
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw fail('Use HTTPS for remote model providers. HTTP is supported for localhost models.');
  if (!model || model.length > 200) throw fail('Enter a model identifier.');
  if (!key) throw fail('Enter an API key (use any non-empty value for a local provider that needs no key).');
  return { model, apiKey: key, baseUrl: url.href.replace(/\/+$/, '') };
}

