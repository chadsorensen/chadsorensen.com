<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  cleanTag,
  formatIngredient,
  ingredientsToText,
  parseIngredientText,
  parseStepsText,
  stepsToText,
  type Recipe,
  type RecipeFields,
} from '../../shared/mise'

const props = defineProps<{
  recipe: Recipe | null
  knownTags: string[]
  /** Returns an error message, or null once saved. */
  save: (fields: RecipeFields) => string | null
}>()
const emit = defineEmits<{ cancel: []; remove: [] }>()

const r = props.recipe
const looksLikeUrl = (s: string) => /^(https?:\/\/|www\.)|^[\w-]+\.[a-z]{2,}(\/|$)/i.test(s.trim())

const form = ref({
  title: r?.title ?? '',
  description: r?.description ?? '',
  tags: [...(r?.tags ?? [])],
  tagInput: '',
  servings: r?.servings ?? ('' as number | ''),
  prep: r?.prepMinutes ?? ('' as number | ''),
  cook: r?.cookMinutes ?? ('' as number | ''),
  ingredients: r ? ingredientsToText(r.ingredients) : '',
  steps: r ? stepsToText(r.steps) : '',
  notes: r?.notes ?? '',
  source: r?.sourceUrl || r?.sourceText || '',
  sourceLabel: r?.sourceUrl ? r.sourceText : '',
  image: r?.image ?? '',
})
const error = ref('')
const showPreview = ref(false)

const parsed = computed(() => parseIngredientText(form.value.ingredients))
const stepCount = computed(() => parseStepsText(form.value.steps).length)
const suggestions = computed(() => props.knownTags.filter((t) => !form.value.tags.includes(t)).slice(0, 12))
const sourceIsUrl = computed(() => looksLikeUrl(form.value.source))

function addTag(raw: string) {
  for (const part of raw.split(',')) {
    const tag = cleanTag(part)
    if (tag && !form.value.tags.includes(tag)) form.value.tags.push(tag)
  }
  form.value.tagInput = ''
}

function onTagKey(e: KeyboardEvent) {
  if (e.key === 'Enter' || e.key === ',') {
    e.preventDefault()
    addTag(form.value.tagInput)
  } else if (e.key === 'Backspace' && !form.value.tagInput) {
    form.value.tags.pop()
  }
}

const num = (v: number | '') => (v === '' || v === null ? null : Number(v))

function submit() {
  const f = form.value
  if (f.tagInput.trim()) addTag(f.tagInput)
  const source = f.source.trim()
  error.value =
    props.save({
      title: f.title,
      description: f.description,
      tags: f.tags,
      servings: num(f.servings),
      prepMinutes: num(f.prep),
      cookMinutes: num(f.cook),
      ingredients: parsed.value,
      steps: parseStepsText(f.steps),
      notes: f.notes,
      sourceUrl: sourceIsUrl.value ? source : '',
      sourceText: sourceIsUrl.value ? f.sourceLabel : source,
      image: f.image,
    }) ?? ''
}
</script>

<template>
  <form class="form" @submit.prevent="submit">
    <nav class="bar">
      <button type="button" class="btn btn--quiet" @click="emit('cancel')">Cancel</button>
      <strong>{{ recipe ? 'Edit recipe' : 'New recipe' }}</strong>
      <button type="submit" class="btn">Save</button>
    </nav>

    <p v-if="error" class="error" role="alert">{{ error }}</p>

    <label class="field">
      <span>Name</span>
      <input v-model="form.title" required maxlength="200" placeholder="Grandma's banana bread" />
    </label>

    <label class="field">
      <span>Description <em>optional</em></span>
      <textarea v-model="form.description" rows="2" maxlength="1000" placeholder="A line or two about it" />
    </label>

    <div class="field">
      <span>Tags</span>
      <div class="tagbox">
        <button v-for="tag in form.tags" :key="tag" type="button" class="chip chip--on" @click="form.tags = form.tags.filter((t) => t !== tag)">
          {{ tag }} <span aria-label="remove">×</span>
        </button>
        <input
          v-model="form.tagInput"
          placeholder="dinner, baking…"
          enterkeyhint="done"
          autocapitalize="none"
          @keydown="onTagKey"
          @blur="form.tagInput.trim() && addTag(form.tagInput)"
        />
      </div>
      <div v-if="suggestions.length" class="suggest">
        <button v-for="tag in suggestions" :key="tag" type="button" class="chip" @click="addTag(tag)">+ {{ tag }}</button>
      </div>
    </div>

    <div class="row">
      <label class="field">
        <span>Servings</span>
        <input v-model.number="form.servings" type="number" inputmode="numeric" min="1" max="500" />
      </label>
      <label class="field">
        <span>Prep (min)</span>
        <input v-model.number="form.prep" type="number" inputmode="numeric" min="1" />
      </label>
      <label class="field">
        <span>Cook (min)</span>
        <input v-model.number="form.cook" type="number" inputmode="numeric" min="1" />
      </label>
    </div>

    <label class="field">
      <span>Ingredients</span>
      <textarea
        v-model="form.ingredients"
        rows="10"
        placeholder="One per line, like:&#10;1 1/2 cups flour, sifted&#10;2 large eggs&#10;&#10;For the glaze:&#10;1 cup powdered sugar"
      />
      <small class="hint">
        One per line. A line ending in “:” starts a section.
        <button v-if="parsed.length" type="button" class="link" @click="showPreview = !showPreview">
          {{ showPreview ? 'Hide' : 'Check' }} how {{ parsed.length }} {{ parsed.length === 1 ? 'line reads' : 'lines read' }}
        </button>
      </small>
      <ul v-if="showPreview && parsed.length" class="preview">
        <li v-for="(ing, i) in parsed" :key="i">
          <em v-if="ing.group && (i === 0 || parsed[i - 1]?.group !== ing.group)">{{ ing.group }}</em>
          <span :class="{ noqty: ing.qty === null }">{{ formatIngredient(ing) }}</span>
          <small v-if="ing.qty === null">no amount, won't scale</small>
        </li>
      </ul>
    </label>

    <label class="field">
      <span>Steps</span>
      <textarea
        v-model="form.steps"
        rows="10"
        placeholder="Leave a blank line between steps.&#10;&#10;Heat the oven to 350°F.&#10;&#10;Mash the bananas…"
      />
      <small class="hint">Leave a blank line between steps. {{ stepCount ? `${stepCount} step${stepCount === 1 ? '' : 's'}` : '' }}</small>
    </label>

    <label class="field">
      <span>Notes <em>optional</em></span>
      <textarea v-model="form.notes" rows="3" maxlength="5000" />
    </label>

    <label class="field">
      <span>Source <em>optional</em></span>
      <input v-model="form.source" maxlength="2000" placeholder="A link, or “Mom’s recipe card”" autocapitalize="none" />
    </label>
    <label v-if="sourceIsUrl" class="field">
      <span>Source name <em>optional</em></span>
      <input v-model="form.sourceLabel" maxlength="200" placeholder="NYT Cooking" />
    </label>

    <label class="field">
      <span>Photo link <em>optional</em></span>
      <input v-model="form.image" type="url" inputmode="url" maxlength="2000" placeholder="https://…" autocapitalize="none" />
    </label>

    <div class="actions">
      <button type="submit" class="btn btn--wide">Save recipe</button>
      <button v-if="recipe" type="button" class="btn btn--danger" @click="emit('remove')">Delete recipe</button>
    </div>
  </form>
</template>

<style scoped>
.bar {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 0 -20px 8px;
  padding: 10px 20px;
  background: color-mix(in srgb, var(--bg) 92%, transparent);
  backdrop-filter: blur(8px);
  border-bottom: 1px solid var(--line);
}

.error {
  margin: 8px 0;
  padding: 10px 14px;
  border-radius: 10px;
  background: var(--accent-soft);
  color: var(--accent-ink);
  font-weight: 600;
}

.field {
  display: block;
  margin-top: 16px;
}

.field > span {
  display: block;
  margin-bottom: 6px;
  font-size: 14px;
  font-weight: 700;
}

.field em {
  font-style: normal;
  font-weight: 400;
  color: var(--muted);
}

input,
textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 12px 14px;
  border: 1px solid var(--line-strong);
  border-radius: 10px;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-size: 16px; /* 16px stops iOS from zooming in */
  line-height: 1.45;
}

textarea {
  resize: vertical;
}

input:focus,
textarea:focus {
  outline: 2px solid var(--accent);
  outline-offset: -1px;
}

.row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}

.tagbox {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  padding: 6px;
  border: 1px solid var(--line-strong);
  border-radius: 10px;
  background: var(--surface);
}

.tagbox input {
  flex: 1;
  min-width: 120px;
  border: 0;
  padding: 6px;
}

.tagbox input:focus {
  outline: none;
}

.suggest {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.hint {
  display: block;
  margin-top: 6px;
  color: var(--muted);
  font-size: 13px;
}

.link {
  border: 0;
  background: none;
  padding: 0;
  color: var(--accent);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.preview {
  margin: 8px 0 0;
  padding: 10px 14px;
  list-style: none;
  border-radius: 10px;
  background: var(--surface);
  border: 1px dashed var(--line-strong);
  font-size: 15px;
}

.preview li {
  padding: 3px 0;
}

.preview em {
  display: block;
  margin-top: 6px;
  font-style: normal;
  font-size: 12px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--muted);
}

.preview small {
  margin-left: 8px;
  color: var(--muted);
}

.noqty {
  color: var(--ink-soft);
}

.actions {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 28px;
}
</style>
