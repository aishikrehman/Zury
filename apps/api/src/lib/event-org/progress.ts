export type Progress = { done: number; total: number };
const running: Record<'fountain' | 'feather', Map<string, Progress>> = { fountain: new Map(), feather: new Map() };

export const progressOf = (kind: 'fountain' | 'feather', code: string): Progress | null => (code && running[kind].get(code)) || null;
export function setProgress(kind: 'fountain' | 'feather', code: string, p: Progress | null): void {
  if (!code) return;
  if (p) running[kind].set(code, p);
  else running[kind].delete(code);
}
