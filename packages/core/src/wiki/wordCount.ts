export { countZtools } from './wikitext';

export function countPlain(text: unknown): number {
  return String(text || '').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

/** Every wiki, every event: the ztools rule. */
export function methodFor(_wiki?: string, _method?: string): 'ztools' {
  return 'ztools';
}
