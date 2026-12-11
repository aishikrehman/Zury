import { prisma } from '@zury/db';
import { isValidTimezone } from '../utils/time';
import type { Loose } from '../types';
import * as directory from './userDirectory';

const LANGUAGE_CODE = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i;

async function syncFromWikimedia({ wikimediaId, username, homeWiki, registeredAt }: { wikimediaId: number; username: string; homeWiki?: string | null; registeredAt?: Date | null }) {
  const now = new Date();
  const known = await prisma.user.findUnique({ where: { wikimediaId } });
  if (known && known.username !== username) await directory.renameTo(known, username);
  else if (!known) await directory.freeName(username, wikimediaId);
  return prisma.$transaction(async (tx) => {
    return tx.user.upsert({
      where: { wikimediaId },
      update: {
        username,
        nameCheckedAt: now,
        lastLoginAt: now,
        ...(homeWiki && { homeWiki }),
        ...(registeredAt && { wikimediaRegisteredAt: registeredAt }),
      },
      create: {
        wikimediaId,
        username,
        homeWiki,
        wikimediaRegisteredAt: registeredAt,
        nameCheckedAt: now,
        lastLoginAt: now,
        firstLoginAt: now,
      },
    }).then(async (u) => {
      if (!u.firstLoginAt) return tx.user.update({ where: { id: u.id }, data: { firstLoginAt: now } });
      return u;
    });
  });
}


function validatePreferences({ preferredLanguage, timezone }: { preferredLanguage?: string | null; timezone?: string | null }, knownLanguage: (code: string) => boolean = () => true) {
  const errors: Record<string, string> = {};
  const lang = (preferredLanguage || '').trim();
  const tz = (timezone || '').trim();

  if (lang && (!LANGUAGE_CODE.test(lang) || !knownLanguage(lang))) errors.preferredLanguage = 'Unknown language.';
  if (tz && !isValidTimezone(tz)) errors.timezone = 'Unknown timezone.';

  return { errors, values: { preferredLanguage: lang || null, timezone: tz || null } };
}

function updatePreferences(userId: number, values: Loose) {
  return prisma.user.update({ where: { id: userId }, data: values });
}

export {
  syncFromWikimedia,
  validatePreferences,
  updatePreferences,
};
