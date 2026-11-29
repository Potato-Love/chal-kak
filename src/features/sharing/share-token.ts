export function isShareToken(token: string) {
  return token.length === 64 && /^[0-9a-f]+$/.test(token);
}
