export function readApplicationStyleNonce() {
  const nonce = globalThis.document?.querySelector<HTMLStyleElement>('style#app-style-nonce')?.nonce
  return nonce && /^[A-Za-z0-9+/_-]+={0,2}$/.test(nonce) ? nonce : ''
}
