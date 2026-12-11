import { ref } from 'vue';

export type ToastKind = 'success' | 'warn' | 'error';
export const toast = ref<{ kind: ToastKind; message: string; at: number } | null>(null);
export function say(kind: ToastKind, message: string) { toast.value = { kind, message, at: Date.now() }; }
