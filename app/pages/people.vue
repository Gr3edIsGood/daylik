<script setup lang="ts">
import { Search, Plus, Phone, Mail, Check, Trash2 } from '@lucide/vue'

import { useContactsStore } from '~/stores/contacts'
import { useUndo }          from '~/composables/useUndo'
import type { Contact, ContactRelationship } from '~/types'

const contactsStore = useContactsStore()
const undo          = useUndo()
const { t, locale } = useI18n()

const searchQuery     = ref('')
const showAddModal    = ref(false)
const showDetailModal = ref(false)
const selectedContact = ref<Contact | null>(null)

// ── Filtered contacts ──────────────────────────────────────────────────────────
const filtered = computed(() => {
  const q = searchQuery.value.toLowerCase().trim()
  const list = contactsStore.sorted
  if (!q) return list
  return list.filter(c =>
    c.name.toLowerCase().includes(q) ||
    c.company?.toLowerCase().includes(q) ||
    c.role?.toLowerCase().includes(q) ||
    c.tags.some(t => t.toLowerCase().includes(q)),
  )
})

const reconnect = computed(() => searchQuery.value ? [] : contactsStore.needsReconnect.slice(0, 6))

// Only close the card on success: on a failed delete the store has already
// put the contact back and the toast says what went wrong.
async function removeSelected() {
  const contact = selectedContact.value
  if (!contact) return
  const result = await undo.track(
    'contact',
    () => contactsStore.remove(contact.id),
    undoId => contactsStore.restore(undoId),
  )
  if (result) showDetailModal.value = false
}

async function removeNote(noteId: string) {
  const contact = selectedContact.value
  if (!contact) return
  await undo.track(
    'contact_note',
    () => contactsStore.removeNote(contact.id, noteId),
    undoId => contactsStore.restoreNote(undoId),
  )
}

function daysSince(dateStr?: string) {
  if (!dateStr) return null
  const d = Math.floor((Date.now() - new Date(dateStr).getTime()) / 86_400_000)
  if (d === 0) return t('common.today')
  if (d === 1) return t('common.yesterday')
  if (d < 30)  return t('today.days_ago', { n: d }, d)
  if (d < 365) return t('people.months_ago', { n: Math.floor(d / 30) })
  return t('people.years_ago', { n: Math.floor(d / 365) })
}

// ── Add form ───────────────────────────────────────────────────────────────────
const form = reactive({
  name: '', relationship: 'friend' as ContactRelationship,
  company: '', role: '', email: '', phone: '', lastContactDate: '', tags: '',
})
function resetForm() {
  Object.assign(form, { name: '', relationship: 'friend', company: '', role: '', email: '', phone: '', lastContactDate: '', tags: '' })
}
function saveContact() {
  if (!form.name.trim()) return
  contactsStore.add({
    name:            form.name.trim(),
    relationship:    form.relationship,
    company:         form.company.trim()         || undefined,
    role:            form.role.trim()            || undefined,
    email:           form.email.trim()           || undefined,
    phone:           form.phone.trim()           || undefined,
    lastContactDate: form.lastContactDate        || undefined,
    tags:            form.tags.split(',').map(t => t.trim()).filter(Boolean),
  })
  resetForm()
  showAddModal.value = false
}

// ── Note input ─────────────────────────────────────────────────────────────────
const noteInput = ref('')
function addNote() {
  if (!selectedContact.value || !noteInput.value.trim()) return
  contactsStore.addNote(selectedContact.value.id, noteInput.value.trim())
  noteInput.value = ''
}

function formatNoteDate(str: string) {
  return new Date(str).toLocaleDateString(locale.value === 'ru' ? 'ru-RU' : 'en-US')
}

function openContact(c: Contact) { selectedContact.value = c; showDetailModal.value = true }

const RELATIONSHIPS: ContactRelationship[] = ['friend', 'family', 'colleague', 'client', 'mentor', 'other']
</script>

<template>
  <LayoutPageShell :title="t('people.title')" :width="680">
    <template #actions>
      <button type="button" class="icon-btn" :aria-label="t('people.add_person')" :title="t('people.add_person')" @click="showAddModal = true">
        <Plus :size="22" />
      </button>
    </template>

    <template #toolbar>
      <div class="relative mt-5">
        <Search :size="18" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <UiInput v-model="searchQuery" :placeholder="t('people.search')" :aria-label="t('people.search')" class="h-11 rounded-md pl-10 text-base" />
      </div>
    </template>

    <section v-if="reconnect.length" class="pb-7">
      <h2 class="section-title pb-1">{{ t('people.reconnect') }}</h2>
      <ul class="rows">
        <li v-for="c in reconnect" :key="c.id" class="flex items-center gap-2">
          <button type="button" class="flex min-w-0 flex-1 items-center gap-3 py-3 text-left" @click="openContact(c)">
            <UiAvatar :name="c.name" :color="c.color" size="md" />
            <span class="min-w-0 flex-1">
              <span class="block truncate">{{ c.name }}</span>
              <span class="block text-xs text-muted-foreground">
                {{ c.lastContactDate ? `${t('people.last_contact_label')} ${daysSince(c.lastContactDate)}` : t('people.never_contacted') }}
              </span>
            </span>
          </button>
          <button
            type="button"
            class="icon-btn"
            :aria-label="`${t('people.mark_contacted')}: ${c.name}`"
            :title="t('people.mark_contacted')"
            @click="contactsStore.markContacted(c.id)"
          >
            <Check :size="20" />
          </button>
        </li>
      </ul>
    </section>

    <EmptyState v-if="!filtered.length" :title="searchQuery ? t('people.no_matches') : t('people.no_contacts_yet')">
      <UiButton v-if="!searchQuery" class="h-11" @click="showAddModal = true">{{ t('people.add_person') }}</UiButton>
    </EmptyState>

    <section v-else>
      <h2 class="section-title pb-1">
        {{ searchQuery ? t('people.results') : t('people.all') }}
        <span class="ml-1 font-normal text-muted-foreground">{{ filtered.length }}</span>
      </h2>
      <ul class="rows">
        <li v-for="c in filtered" :key="c.id">
          <button type="button" class="flex w-full items-center gap-3 py-3 text-left" @click="openContact(c)">
            <UiAvatar :name="c.name" :color="c.color" size="md" />
            <span class="min-w-0 flex-1">
              <span class="block truncate">{{ c.name }}</span>
              <span class="block truncate text-xs text-muted-foreground">
                {{ t(`people.relationships.${c.relationship}`, c.relationship) }}<template v-if="c.company"> · {{ c.company }}</template>
              </span>
            </span>
            <span v-if="c.lastContactDate" class="flex-none text-xs text-muted-foreground">{{ daysSince(c.lastContactDate) }}</span>
          </button>
        </li>
      </ul>
    </section>

    <!-- Add contact -->
    <UiModal :title="t('people.add_person')" :show="showAddModal" @close="showAddModal = false; resetForm()">
      <div class="space-y-4">
        <UiInput v-model="form.name" :placeholder="t('people.name')" :aria-label="t('people.name')" class="h-11 text-base" />

        <div role="group" :aria-label="t('people.relationship')">
          <p class="mb-2 text-xs text-muted-foreground">{{ t('people.relationship') }}</p>
          <div class="flex flex-wrap gap-2">
            <button
              v-for="rel in RELATIONSHIPS"
              :key="rel"
              type="button"
              class="min-h-11 rounded-md border px-3 transition-colors"
              :class="form.relationship === rel ? 'bg-foreground text-background border-foreground' : 'border-input'"
              :aria-pressed="form.relationship === rel"
              @click="form.relationship = rel"
            >{{ t(`people.relationships.${rel}`) }}</button>
          </div>
        </div>

        <div class="grid grid-cols-2 gap-3">
          <label class="block min-w-0">
            <span class="mb-1 block text-xs text-muted-foreground">{{ t('people.company') }}</span>
            <UiInput v-model="form.company" class="h-11 text-base" />
          </label>
          <label class="block min-w-0">
            <span class="mb-1 block text-xs text-muted-foreground">{{ t('people.role') }}</span>
            <UiInput v-model="form.role" class="h-11 text-base" />
          </label>
        </div>
        <label class="block">
          <span class="mb-1 block text-xs text-muted-foreground">{{ t('people.email') }}</span>
          <UiInput v-model="form.email" type="email" placeholder="email@example.com" class="h-11 text-base" />
        </label>
        <label class="block">
          <span class="mb-1 block text-xs text-muted-foreground">{{ t('people.last_contact') }}</span>
          <UiInput v-model="form.lastContactDate" type="date" class="h-11 text-base" />
        </label>
        <label class="block">
          <span class="mb-1 block text-xs text-muted-foreground">{{ t('people.tags') }}</span>
          <UiInput v-model="form.tags" :placeholder="t('people.tags_placeholder')" class="h-11 text-base" />
        </label>
      </div>
      <template #footer>
        <UiButton class="h-11 w-full text-base" :disabled="!form.name.trim()" @click="saveContact">
          {{ t('people.add_person') }}
        </UiButton>
      </template>
    </UiModal>

    <!-- Contact detail -->
    <UiModal
      v-if="selectedContact"
      :title="selectedContact.name"
      :show="showDetailModal"
      @close="showDetailModal = false"
    >
      <div class="space-y-5">
        <div class="flex items-center gap-4">
          <UiAvatar :name="selectedContact.name" :color="selectedContact.color" size="lg" />
          <div class="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <p>
              {{ t(`people.relationships.${selectedContact.relationship}`) }}<template v-if="selectedContact.company"> · {{ selectedContact.company }}</template>
            </p>
            <p v-if="selectedContact.role" class="text-xs text-muted-foreground">{{ selectedContact.role }}</p>
          </div>
        </div>

        <div v-if="selectedContact.email || selectedContact.phone || selectedContact.lastContactDate">
          <a v-if="selectedContact.email" :href="`mailto:${selectedContact.email}`" class="flex min-h-11 items-center gap-3">
            <Mail :size="18" class="flex-none text-muted-foreground" />
            <span class="min-w-0 underline underline-offset-4 [overflow-wrap:anywhere]">{{ selectedContact.email }}</span>
          </a>
          <a v-if="selectedContact.phone" :href="`tel:${selectedContact.phone}`" class="flex min-h-11 items-center gap-3">
            <Phone :size="18" class="flex-none text-muted-foreground" />
            <span class="min-w-0 underline underline-offset-4 [overflow-wrap:anywhere]">{{ selectedContact.phone }}</span>
          </a>
          <p v-if="selectedContact.lastContactDate" class="mt-1 text-xs text-muted-foreground">
            {{ t('people.last_contact_label') }} {{ daysSince(selectedContact.lastContactDate) }}
          </p>
        </div>

        <section>
          <h3 class="section-title mb-2">
            {{ t('people.notes') }}
            <span class="ml-1 font-normal text-muted-foreground">{{ selectedContact.notes.length }}</span>
          </h3>
          <div class="flex gap-2">
            <UiInput v-model="noteInput" :placeholder="t('people.add_note')" :aria-label="t('people.add_note')" class="h-11 min-w-0 flex-1 text-base" @keyup.enter="addNote" />
            <UiButton variant="outline" size="icon-lg" class="flex-none" :disabled="!noteInput.trim()" :aria-label="t('common.add')" @click="addNote">
              <Check :size="18" />
            </UiButton>
          </div>
          <ul class="rows mt-2 max-h-48 overflow-y-auto">
            <li v-for="note in selectedContact.notes" :key="note.id" class="flex items-start gap-2 py-3">
              <div class="min-w-0 flex-1">
                <p class="[overflow-wrap:anywhere]">{{ note.content }}</p>
                <p class="mt-1 text-xs text-muted-foreground">{{ formatNoteDate(note.createdAt) }}</p>
              </div>
              <button type="button" class="icon-btn" :aria-label="t('common.delete')" @click="removeNote(note.id)">
                <Trash2 :size="18" />
              </button>
            </li>
          </ul>
        </section>
      </div>

      <template #footer>
        <div class="flex items-center gap-2">
            <UiButton
            variant="ghost"
            class="h-11 text-base text-destructive hover:bg-destructive/10 hover:text-destructive"
            @click="removeSelected"
          >{{ t('common.delete') }}</UiButton>
          <UiButton class="h-11 flex-1 text-base" @click="contactsStore.markContacted(selectedContact.id); showDetailModal = false">
            {{ t('people.mark_contacted') }}
          </UiButton>
        </div>
      </template>
    </UiModal>
  </LayoutPageShell>
</template>
