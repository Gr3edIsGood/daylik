<script setup lang="ts">
import { Search, UserPlus, Phone, Mail, ChevronRight, MessageSquare, Check, X } from '@lucide/vue'
import { useContactsStore } from '~/stores/contacts'
import type { Contact, ContactRelationship } from '~/types'

const contactsStore = useContactsStore()
const { t } = useI18n()

const searchQuery = ref('')
const showAddSheet  = ref(false)
const selectedContact = ref<Contact | null>(null)
const showDetailSheet = ref(false)

// ── Filtered / grouped contacts ───────────────────────────────────────────────
const filtered = computed(() => {
  const q = searchQuery.value.toLowerCase().trim()
  const list = contactsStore.sorted
  if (!q) return list
  return list.filter(
    (c) =>
      c.name.toLowerCase().includes(q) ||
      c.company?.toLowerCase().includes(q) ||
      c.role?.toLowerCase().includes(q) ||
      c.tags.some((t) => t.toLowerCase().includes(q)),
  )
})

const needsReconnect = computed(() => contactsStore.needsReconnect)

function daysSince(dateStr?: string) {
  if (!dateStr) return null
  const d = Math.floor((Date.now() - new Date(dateStr).getTime()) / (1000 * 60 * 60 * 24))
  if (d === 0) return t('common.today')
  if (d === 1) return t('common.yesterday')
  if (d < 30)  return t('today.days_ago', { n: d })
  if (d < 365) return t('people.months_ago', { n: Math.floor(d / 30) })
  return t('people.years_ago', { n: Math.floor(d / 365) })
}

// ── Add form ──────────────────────────────────────────────────────────────────
const form = reactive({
  name:            '',
  relationship:    'friend' as ContactRelationship,
  company:         '',
  role:            '',
  email:           '',
  phone:           '',
  lastContactDate: '',
  tags:            '',
})

function resetForm() {
  Object.assign(form, { name: '', relationship: 'friend', company: '', role: '', email: '', phone: '', lastContactDate: '', tags: '' })
}

function saveContact() {
  if (!form.name.trim()) return
  contactsStore.add({
    name:            form.name.trim(),
    relationship:    form.relationship,
    company:         form.company.trim() || undefined,
    role:            form.role.trim() || undefined,
    email:           form.email.trim() || undefined,
    phone:           form.phone.trim() || undefined,
    lastContactDate: form.lastContactDate || undefined,
    tags:            form.tags.split(',').map((t) => t.trim()).filter(Boolean),
  })
  resetForm()
  showAddSheet.value = false
}

// ── Note input ────────────────────────────────────────────────────────────────
const noteInput = ref('')
function addNote() {
  if (!selectedContact.value || !noteInput.value.trim()) return
  contactsStore.addNote(selectedContact.value.id, noteInput.value.trim())
  noteInput.value = ''
}

function openContact(c: Contact) {
  selectedContact.value = c
  showDetailSheet.value = true
}
</script>

<template>
  <div class="pb-nav">
    <!-- Header -->
    <div class="sticky top-0 z-30 bg-background/90 backdrop-blur border-b border-border px-4 pt-safe pb-3">
      <div class="flex items-center justify-between mb-3">
        <h1 class="text-xl font-semibold">{{ t('people.title') }}</h1>
        <UiButton size="icon-sm" variant="ghost" @click="showAddSheet = true">
          <UserPlus :size="18" />
        </UiButton>
      </div>
      <div class="relative">
        <Search :size="15" class="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <UiInput v-model="searchQuery" :placeholder="t('people.search')" class="pl-9 h-9" />
      </div>
    </div>

    <div class="px-4 py-5 space-y-6">

      <!-- Reconnect section -->
      <section v-if="!searchQuery && needsReconnect.length">
        <h2 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">{{ t('people.reconnect') }}</h2>
        <div class="space-y-2">
          <div
            v-for="c in needsReconnect.slice(0, 5)"
            :key="c.id"
            class="flex items-center gap-3 px-3 py-2.5 rounded-xl border bg-amber-50 border-amber-200 cursor-pointer"
            @click="openContact(c)"
          >
            <UiAvatar :name="c.name" :color="c.color" size="sm" />
            <div class="flex-1 min-w-0">
              <p class="text-sm font-medium truncate">{{ c.name }}</p>
              <p class="text-xs text-amber-600">{{ t('people.last') }} {{ daysSince(c.lastContactDate) ?? t('common.never') }}</p>
            </div>
            <UiButton size="sm" variant="outline" class="text-xs h-7 px-2 flex-shrink-0"
              @click.stop="contactsStore.markContacted(c.id)">
              <Check :size="12" />
              {{ t('people.reached_out') }}
            </UiButton>
          </div>
        </div>
      </section>

      <!-- All people -->
      <section>
        <h2 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">
          {{ searchQuery ? t('people.results') : t('people.all') }}
          <span class="ml-1 font-normal">({{ filtered.length }})</span>
        </h2>

        <div v-if="!filtered.length" class="text-center py-10">
          <p class="text-muted-foreground text-sm mb-3">
            {{ searchQuery ? t('people.no_matches') : t('people.no_contacts_yet') }}
          </p>
          <UiButton size="sm" variant="outline" @click="showAddSheet = true">{{ t('people.add_someone') }}</UiButton>
        </div>

        <div class="space-y-2">
          <div
            v-for="c in filtered"
            :key="c.id"
            class="flex items-center gap-3 px-3 py-2.5 rounded-xl border bg-card cursor-pointer active:bg-muted"
            @click="openContact(c)"
          >
            <UiAvatar :name="c.name" :color="c.color" size="md" />
            <div class="flex-1 min-w-0">
              <p class="text-sm font-medium truncate">{{ c.name }}</p>
              <p class="text-xs text-muted-foreground truncate">
                <span>{{ t(`people.relationships.${c.relationship}`, c.relationship) }}</span>
                <span v-if="c.company"> · {{ c.company }}</span>
              </p>
            </div>
            <div class="text-right flex-shrink-0">
              <p v-if="c.lastContactDate" class="text-xs text-muted-foreground">
                {{ daysSince(c.lastContactDate) }}
              </p>
              <ChevronRight :size="14" class="text-muted-foreground mt-0.5 ml-auto" />
            </div>
          </div>
        </div>
      </section>

    </div>

    <!-- Add contact sheet -->
    <UiSheet :open="showAddSheet" @update:open="showAddSheet = $event">
      <UiSheetContent side="bottom" class="max-h-[85vh] overflow-y-auto">
        <UiSheetHeader>
          <UiSheetTitle>{{ t('people.add_person') }}</UiSheetTitle>
        </UiSheetHeader>
        <div class="space-y-3 mt-4">
          <div>
            <label class="text-xs font-medium text-muted-foreground">{{ t('people.name') }}</label>
            <UiInput v-model="form.name" :placeholder="t('people.full_name_placeholder')" class="mt-1" />
          </div>
          <div>
            <label class="text-xs font-medium text-muted-foreground">{{ t('people.relationship') }}</label>
            <select v-model="form.relationship" class="mt-1 flex h-10 w-full rounded-lg border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              <option value="friend">{{ t('people.relationships.friend') }}</option>
              <option value="family">{{ t('people.relationships.family') }}</option>
              <option value="colleague">{{ t('people.relationships.colleague') }}</option>
              <option value="client">{{ t('people.relationships.client') }}</option>
              <option value="mentor">{{ t('people.relationships.mentor') }}</option>
              <option value="other">{{ t('people.relationships.other') }}</option>
            </select>
          </div>
          <div class="grid grid-cols-2 gap-2">
            <div>
              <label class="text-xs font-medium text-muted-foreground">{{ t('people.company') }}</label>
              <UiInput v-model="form.company" :placeholder="t('people.company')" class="mt-1" />
            </div>
            <div>
              <label class="text-xs font-medium text-muted-foreground">{{ t('people.role') }}</label>
              <UiInput v-model="form.role" :placeholder="t('people.role')" class="mt-1" />
            </div>
          </div>
          <div>
            <label class="text-xs font-medium text-muted-foreground">{{ t('people.email') }}</label>
            <UiInput v-model="form.email" type="email" placeholder="email@example.com" class="mt-1" />
          </div>
          <div>
            <label class="text-xs font-medium text-muted-foreground">{{ t('people.last_contact') }}</label>
            <UiInput v-model="form.lastContactDate" type="date" class="mt-1" />
          </div>
          <div>
            <label class="text-xs font-medium text-muted-foreground">{{ t('people.tags') }}</label>
            <UiInput v-model="form.tags" placeholder="work, vc, advisor" class="mt-1" />
          </div>
        </div>
        <UiSheetFooter class="mt-4 flex gap-2">
          <UiButton variant="outline" class="flex-1" @click="showAddSheet = false; resetForm()">{{ t('common.cancel') }}</UiButton>
          <UiButton class="flex-1" :disabled="!form.name.trim()" @click="saveContact">{{ t('common.add') }}</UiButton>
        </UiSheetFooter>
      </UiSheetContent>
    </UiSheet>

    <!-- Contact detail sheet -->
    <UiSheet :open="showDetailSheet" @update:open="showDetailSheet = $event">
      <UiSheetContent side="bottom" class="max-h-[85vh] overflow-y-auto">
        <template v-if="selectedContact">
          <UiSheetHeader>
            <div class="flex items-center gap-3">
              <UiAvatar :name="selectedContact.name" :color="selectedContact.color" size="lg" />
              <div>
                <UiSheetTitle>{{ selectedContact.name }}</UiSheetTitle>
                <p class="text-sm text-muted-foreground">
                  {{ selectedContact.relationship }}<span v-if="selectedContact.company"> · {{ selectedContact.company }}</span>
                </p>
              </div>
            </div>
          </UiSheetHeader>

          <div class="space-y-5 mt-4">
            <div class="space-y-2">
              <a v-if="selectedContact.email" :href="`mailto:${selectedContact.email}`"
                class="flex items-center gap-2 text-sm text-primary">
                <Mail :size="14" /> {{ selectedContact.email }}
              </a>
              <a v-if="selectedContact.phone" :href="`tel:${selectedContact.phone}`"
                class="flex items-center gap-2 text-sm text-primary">
                <Phone :size="14" /> {{ selectedContact.phone }}
              </a>
              <p v-if="selectedContact.lastContactDate" class="text-sm text-muted-foreground">
                {{ t('people.last_contact_label') }} {{ daysSince(selectedContact.lastContactDate) }}
              </p>
            </div>

            <UiSeparator />

            <div>
              <div class="flex items-center gap-2 mb-2">
                <MessageSquare :size="14" class="text-muted-foreground" />
                <span class="text-sm font-medium">{{ t('people.notes') }} ({{ selectedContact.notes.length }})</span>
              </div>
              <div class="flex gap-2 mb-3">
                <UiInput v-model="noteInput" :placeholder="t('people.add_note')" class="flex-1 h-9" @keyup.enter="addNote" />
                <UiButton size="icon-sm" @click="addNote" :disabled="!noteInput.trim()">
                  <Check :size="14" />
                </UiButton>
              </div>
              <div class="space-y-2">
                <div
                  v-for="note in selectedContact.notes"
                  :key="note.id"
                  class="rounded-lg bg-muted px-3 py-2 text-sm"
                >
                  <p>{{ note.content }}</p>
                  <p class="text-xs text-muted-foreground mt-1">{{ new Date(note.createdAt).toLocaleDateString() }}</p>
                </div>
              </div>
            </div>

            <UiButton variant="outline" class="w-full" @click="contactsStore.markContacted(selectedContact.id)">
              <Check :size="14" /> {{ t('people.mark_contacted') }}
            </UiButton>
          </div>
        </template>
      </UiSheetContent>
    </UiSheet>
  </div>
</template>
