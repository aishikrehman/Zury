<!-- An event's people: everyone with a role, blocked or with a
     permission change, with the team's tools on each row (components/event/EvPeopleTable.vue). -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, watch } from 'vue';
import { setTitle } from '@/lib/title';
import EvPeopleTable from '@/components/event/EvPeopleTable.vue';
import EvInvites from '@/components/event/EvInvites.vue';
import NotFound from '@/pages/NotFound.vue';

const props = defineProps<{ event: Record<string, any> }>();
const missing = ref(false);
watch(() => props.event.contest.title, (title) => setTitle(`People — ${title}`), { immediate: true });
</script>

<template>
  <NotFound v-if="missing" />
  <div v-else class="page-body"><div class="container-xl" data-live>
    <EvPeopleTable :event="event" only="" @missing="missing = true" />
    <EvInvites :event="event" />
  </div></div>
</template>
