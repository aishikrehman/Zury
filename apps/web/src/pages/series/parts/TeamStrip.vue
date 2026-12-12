<!-- A level's team in one line: the groups running it first, then each person. -->
<script setup lang="ts">
import { t, orgHref } from '../srcKit';
import UserAvatar from '@/components/UserAvatar.vue';

defineProps<{ team: { username: string; avatarUrl?: string | null; role: string }[]; groups?: { role: string; name: string }[] }>();
const GROLE: Record<string, string> = { organizer: 'Organizer', partner: 'Partner', sponsor: 'Sponsor', supporter: 'Supporter' };
</script>

<template>
  <div v-if="team.length || (groups || []).length" class="z-org-people mb-3" :aria-label="t('Team')">
    <i class="ti ti-users" :title="t('Team')"></i>
    <a v-for="g in groups || []" :key="g.role + g.name" :href="orgHref(g.name)" :title="`${g.name} · ${t(GROLE[g.role])}`"><span class="z-org-av"><i class="ti ti-users-group"></i></span><span class="z-org-pn">{{ g.name }}<small>{{ t(GROLE[g.role]) }}</small></span></a>
    <a v-for="u in team" :key="u.username" :href="`/users/${encodeURIComponent(u.username).replace(/%20/g, '_')}`" :title="`${u.username} · ${t(u.role)}`"><UserAvatar class="z-org-av" :name="u.username" :url="u.avatarUrl" /><span class="z-org-pn">{{ u.username }}<small>{{ t(u.role) }}</small></span></a>
  </div>
</template>
