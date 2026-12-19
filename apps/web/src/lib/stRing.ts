const RING: Record<string, string> = {
  active: 'green', upcoming: 'blue', published: 'blue', submission_closed: 'amber', under_review: 'amber',
  paused: 'amber is-hollow', completed: 'black', archived: 'grey', cancelled: 'red', draft: 'grey is-hollow is-dashed',
};

export const stRing = (status: string): string => `z-st z-st-${RING[status] || 'grey'}`;
