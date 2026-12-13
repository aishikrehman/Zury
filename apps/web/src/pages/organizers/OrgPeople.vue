<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import SpotArt from '@/components/SpotArt.vue';
import UserAvatar from '@/components/UserAvatar.vue';
import { t, tn, fmt } from '../admin/kit';

const props = defineProps<{ d: any }>();
const groups = computed(() => ([['Team', 'users-group', 'is-team', props.d.team || []], ['Event organizers', 'crown', 'is-org', props.d.organizers || []]] as [string, string, string, any[]][]).filter((g) => g[3].length));
const userHref = (u: any) => `/users/${encodeURIComponent(u.username).replace(/%20/g, '_')}`;
</script>

<template>
<div class="page-body"><div class="container-xl">
  <div v-if="!groups.length" class="card"><div class="empty"><div class="empty-img"><SpotArt kind="contest" /></div><p class="empty-title">{{ t('Nobody yet.') }}</p></div></div>
  <div v-else class="card"><div class="card-body z-org-ppl">
    <section v-for="[label, icon, cls, list] in groups" :key="label" :class="`z-team-sec ${cls}`">
      <h3 class="z-team-h"><i :class="`ti ti-${icon}`"></i>{{ t(label) }}<span class="z-team-n">{{ fmt(list.length) }}</span></h3>
      <div class="z-team-grid">
        <a v-for="u in list" :key="u.username" class="z-tm" :href="userHref(u)">
          <UserAvatar class="avatar" :name="u.username" :url="u.avatarUrl" />
          <span class="z-tm-body"><span class="z-tm-name">{{ u.username }}</span><span class="z-tm-rights"><span class="z-tm-right">{{ u.role ? t(u.role) : tn('{n} event', '{n} events', u.events) }}</span></span></span>
        </a>
      </div>
    </section>
  </div></div>
</div></div>
</template>
