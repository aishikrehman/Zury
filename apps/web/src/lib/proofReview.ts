import { reactive } from 'vue';

export const proofAccept = reactive({ validate: false, sid: 0 });

export const QUALITY = [
  { level: -1, label: 'Not created', color: '#ffffff' },
  { level: 0, label: 'without text', color: '#dddddd' },
  { level: 1, label: 'not proofread', color: '#ffa0a0' },
  { level: 2, label: 'problematic', color: '#b0b0ff' },
  { level: 3, label: 'proofread', color: '#ffe867' },
  { level: 4, label: 'validated', color: '#90ff90' },
];

export const qualityOf = (level: number | null | undefined) => QUALITY.find((q) => q.level === level) || QUALITY[0];
