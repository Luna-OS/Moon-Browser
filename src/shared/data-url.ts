/** Reading data: URLs (the blocker's $redirect stand-ins come as such). */
export function parseDataUrl(url: string): { type: string; body: Uint8Array<ArrayBuffer> } | null {
  const match = /^data:([^,]*?)(;base64)?,(.*)$/s.exec(url);
  if (!match) return null;
  const [, type, base64, data] = match;
  try {
    const body = base64
      ? Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
      : new TextEncoder().encode(decodeURIComponent(data));
    return { type: type || "text/plain", body };
  } catch {
    return null;
  }
}
