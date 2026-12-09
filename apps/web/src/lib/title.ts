// The tab's title, as the layout writes it: "A — B" translated part by part, else "A — Zury".
import { text } from './shell';

export function setTitle(title?: string) {
  const t = text.value.t;
  document.title = title ? (title.includes(' — ') ? title.split(' — ') : [title, 'Zury']).map((p) => t(p)).join(' — ') : 'Zury';
}
