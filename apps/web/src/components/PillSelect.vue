<!-- A filter pill with a choice: the chosen option is shown as ordinary text (so it always fits, in any script),
     and an invisible <select> covers the pill to open the browser's own list. Works in a GET form via `name`. -->
<script setup lang="ts">
import { computed, ref, watch } from 'vue';

const props = defineProps<{ icon: string; title: string; value: string; options: [string, string][]; on?: boolean; name?: string }>();
const emit = defineEmits<{ change: [value: string, e: Event] }>();
const cur = ref(props.value);
watch(() => props.value, (v) => { cur.value = v; });
const shown = computed(() => (props.options.find(([v]) => v === cur.value) || props.options[0] || ['', ''])[1]);
function onChange(e: Event) {
  cur.value = (e.target as HTMLSelectElement).value;
  emit('change', cur.value, e);
}
</script>

<template>
  <label :class="['z-pill z-pill-pick', on && 'is-on']" :title="title">
    <i :class="`ti ti-${icon}`" aria-hidden="true"></i><span class="z-pill-t">{{ shown }}</span><i class="ti ti-chevron-down z-pill-car" aria-hidden="true"></i>
    <select :name="name" :aria-label="title" :value="cur" @change="onChange"><option v-for="[v, l] in options" :key="v" :value="v">{{ l }}</option></select>
  </label>
</template>
