// Housekeeping.
import { prisma } from '@zury/db';

// Rows whose event, person or entry is gone (tables without a foreign key to clear them).
const ORPHANS = [
  'DELETE x FROM RoundReview x LEFT JOIN Contest y ON y.id = x.contestId WHERE y.id IS NULL',
  'DELETE x FROM RoundReview x LEFT JOIN User y ON y.id = x.jurorId WHERE y.id IS NULL',
  'DELETE x FROM ChatMessage x LEFT JOIN User y ON y.id = x.userId WHERE y.id IS NULL',
  'DELETE x FROM ChatRead x LEFT JOIN User y ON y.id = x.userId WHERE y.id IS NULL',
  'DELETE x FROM ReviewConflict x LEFT JOIN User y ON y.id = x.jurorId WHERE y.id IS NULL',
  'DELETE x FROM ReviewConflict x LEFT JOIN User y ON y.id = x.participantId WHERE y.id IS NULL',
  'DELETE x FROM TalkJob x LEFT JOIN Submission y ON y.id = x.submissionId WHERE y.id IS NULL',
  'DELETE x FROM Fave x LEFT JOIN Submission y ON y.id = x.submissionId WHERE y.id IS NULL',
  'DELETE x FROM Fave x LEFT JOIN User y ON y.id = x.userId WHERE y.id IS NULL',
  'DELETE x FROM Fave x LEFT JOIN Contest y ON y.id = x.contestId WHERE y.id IS NULL',
  'UPDATE Contribution x LEFT JOIN User y ON y.id = x.userId SET x.userId = NULL WHERE x.userId IS NOT NULL AND y.id IS NULL',
  'UPDATE Notification x LEFT JOIN Contest y ON y.id = x.contestId SET x.contestId = NULL WHERE x.contestId IS NOT NULL AND y.id IS NULL',
];

/** Clears rows left behind by deleted events, people and entries; how many. */
export async function cleanOrphans(client: { $executeRawUnsafe: (sql: string) => Promise<number> } = prisma): Promise<number> {
  let n = 0;
  for (const sql of ORPHANS) n += Number(await client.$executeRawUnsafe(sql)) || 0;
  return n;
}
