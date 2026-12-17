<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'

defineProps<{ title: string }>()
const emit = defineEmits<{ close: [] }>()

const onKey = (e: KeyboardEvent) => e.key === 'Escape' && emit('close')
onMounted(() => {
  document.addEventListener('keydown', onKey)
  document.body.style.overflow = 'hidden'
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKey)
  document.body.style.overflow = ''
})
</script>

<template>
  <div class="scrim" @click.self="emit('close')">
    <section class="sheet" role="dialog" aria-modal="true" :aria-label="title">
      <header class="sheet__head">
        <h2>{{ title }}</h2>
        <button type="button" class="sheet__x" aria-label="Close" @click="emit('close')">×</button>
      </header>
      <div class="sheet__body">
        <slot />
      </div>
      <footer v-if="$slots.footer" class="sheet__foot">
        <slot name="footer" />
      </footer>
    </section>
  </div>
</template>

<style scoped>
.scrim {
  position: fixed;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgb(20 14 8 / 0.45);
  animation: fade 0.15s ease;
}

.sheet {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 560px;
  max-height: 88dvh;
  border-radius: 22px 22px 0 0;
  background: var(--bg);
  box-shadow: 0 -10px 40px rgb(0 0 0 / 0.2);
  animation: rise 0.22s cubic-bezier(0.2, 0.9, 0.3, 1.1);
}

.sheet__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18px 20px 8px;
}

.sheet__head h2 {
  margin: 0;
  font-family: var(--serif);
  font-style: italic;
  font-size: 26px;
}

.sheet__x {
  width: 40px;
  height: 40px;
  border: 0;
  border-radius: 50%;
  background: var(--surface);
  color: var(--ink);
  font-size: 24px;
  line-height: 1;
  cursor: pointer;
}

.sheet__body {
  overflow-y: auto;
  padding: 4px 20px 16px;
  overscroll-behavior: contain;
}

.sheet__foot {
  padding: 12px 20px calc(16px + env(safe-area-inset-bottom));
  border-top: 1px solid var(--line);
}

@keyframes rise {
  from {
    transform: translateY(40px);
    opacity: 0;
  }
}

@keyframes fade {
  from {
    opacity: 0;
  }
}
</style>
