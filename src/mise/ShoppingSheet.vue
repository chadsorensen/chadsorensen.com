<script setup lang="ts">
import { computed, ref } from 'vue'
import Sheet from './Sheet.vue'
import { shoppingLines, type ShopEntry } from './shopping'

const props = defineProps<{
  title: string
  entries: ShopEntry[]
  editable: boolean
  send: (titles: string[]) => Promise<{ added: string[]; skipped: string[] } | null>
}>()
const emit = defineEmits<{ close: [] }>()

const lines = computed(() => shoppingLines(props.entries))
// Pantry staples start unticked; everything else is on.
const picked = ref(new Set(lines.value.filter((l) => !l.staple).map((l) => l.key)))
const multi = computed(() => props.entries.length > 1)

function flip(key: string) {
  if (picked.value.has(key)) picked.value.delete(key)
  else picked.value.add(key)
}

const chosen = computed(() => lines.value.filter((l) => picked.value.has(l.key)))
const sending = ref(false)
const result = ref<{ added: string[]; skipped: string[] } | null>(null)

async function submit() {
  if (!chosen.value.length || sending.value) return
  sending.value = true
  result.value = await props.send(chosen.value.map((l) => l.text))
  sending.value = false
}
</script>

<template>
  <Sheet :title="title" @close="emit('close')">
    <template v-if="result">
      <p class="done">
        <strong>{{ result.added.length }}</strong> {{ result.added.length === 1 ? 'thing' : 'things' }} added to
        Shopper.
      </p>
      <p v-if="result.skipped.length" class="muted">Already on the list: {{ result.skipped.join(', ') }}</p>
    </template>

    <template v-else>
      <p v-if="!lines.length" class="muted">No ingredients to shop for.</p>
      <p v-else class="muted">Untick anything you already have.</p>
      <ul class="lines">
        <li v-for="line in lines" :key="line.key" :class="{ off: !picked.has(line.key) }" @click="flip(line.key)">
          <span class="check" aria-hidden="true" />
          <span>
            {{ line.text }}
            <small v-if="multi">{{ line.from.join(', ') }}</small>
          </span>
        </li>
      </ul>
    </template>

    <template #footer>
      <a v-if="result" href="/shopper/" class="btn btn--wide">Open Shopper</a>
      <button
        v-else-if="editable"
        type="button"
        class="btn btn--wide"
        :disabled="!chosen.length || sending"
        @click="submit"
      >
        {{ sending ? 'Adding…' : `Add ${chosen.length} to Shopper` }}
      </button>
      <p v-else class="muted">View-only passphrase: you can see the list but not send it.</p>
    </template>
  </Sheet>
</template>

<style scoped>
.muted {
  margin: 4px 0 10px;
  color: var(--muted);
  font-size: 14px;
}

.done {
  margin: 8px 0;
  font-size: 18px;
}

.lines {
  list-style: none;
  margin: 0;
  padding: 0;
}

.lines li {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  padding: 10px 0;
  border-bottom: 1px solid var(--line);
  font-size: 17px;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.lines small {
  display: block;
  color: var(--muted);
  font-size: 12px;
}

.check {
  flex: none;
  width: 22px;
  height: 22px;
  margin-top: 1px;
  border-radius: 6px;
  background: var(--herb);
  box-shadow: inset 0 0 0 3px var(--bg);
  border: 2px solid var(--herb);
}

.off {
  color: var(--muted);
}

.off .check {
  background: none;
  border-color: var(--line-strong);
}

.btn:disabled {
  opacity: 0.5;
}
</style>
