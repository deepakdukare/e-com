export interface CursorPayload {
  id: string;
  createdAt: string;
}

/**
 * Encodes an opaque base64 cursor matching Section 4.1.4:
 * { id, created_at } -> base64 string
 */
export function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(
    JSON.stringify({ id: payload.id, created_at: payload.createdAt }),
    'utf8'
  ).toString('base64');
}

export function decodeCursor(cursor: string): CursorPayload | null {
  try {
    const raw = Buffer.from(cursor, 'base64').toString('utf8');
    const parsed = JSON.parse(raw) as { id?: string | number; created_at?: string };
    if (parsed.id === undefined || parsed.id === null || !parsed.created_at) return null;
    return { id: String(parsed.id), createdAt: String(parsed.created_at) };
  } catch {
    return null;
  }
}
