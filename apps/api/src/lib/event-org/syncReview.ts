import { prisma } from '@zury/db';

export async function reviewIfUnsynced(): Promise<number> {
  const rows = await prisma.contest.findMany({
    where: {
      deletedAt: null,
      settings: { juryReviewEnabled: false },
      wikis: { some: { OR: [{ fountainCode: { not: '' } }, { featherCode: { not: '' } }] } },
      NOT: { wikis: { some: { OR: [{ fountainCode: { not: '' }, fountainAuto: true, fountainTrackOnly: false }, { featherCode: { not: '' }, featherAuto: true, featherTrackOnly: false }] } } },
    },
    select: { id: true },
  });
  if (!rows.length) return 0;
  return (await prisma.contestSettings.updateMany({ where: { contestId: { in: rows.map((r) => r.id) } }, data: { juryReviewEnabled: true } })).count;
}
