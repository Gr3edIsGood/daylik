<script setup lang="ts">
import { Search, UserPlus, Phone, Mail, Check, Trash2 } from '@lucide/vue'

import { useContactsStore } from '~/stores/contacts'
import type { Contact, ContactRelationship } from '~/types'

const contactsStore = useContactsStore()
const { t }         = useI18n()
const isDesktop     = useIsDesktop()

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

const needsReconnect = computed(() => contactsStore.needsReconnect)

function daysSince(dateStr?: string) {
  if (!dateStr) return null
  const d = Math.floor((Date.now() - new Date(dateStr).getTime()) / 86_400_000)
  if (d === 0) return t('common.today')
  if (d === 1) return t('common.yesterday')
  if (d < 30)  return t('today.days_ago', { n: d })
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

function openContact(c: Contact) { selectedContact.value = c; showDetailModal.value = true }

const RELATIONSHIPS: ContactRelationship[] = ['friend', 'family', 'colleague', 'client', 'mentor', 'other']
</script>

<template>

  <!-- ═══════════════════════════════════════════════════════
       DESKTOP
       ═══════════════════════════════════════════════════════ -->
  <template v-if="isDesktop">
    <div class="d-screen-wrap">

      <!-- Header -->
      <div class="d-screen-header">
        <div class="d-screen-header-inner" style="max-width:1060px">
          <div style="flex:1;min-width:0">
            <div class="d-subtitle">{{ filtered.length }} {{ t('people.title').toLowerCase() }}</div>
            <h1 class="d-title">{{ t('people.title') }}</h1>
          </div>
          <button class="d-btn-primary" @click="showAddModal = true">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>
            {{ t('people.add_person') }}
          </button>
        </div>
      </div>

      <!-- Body -->
      <div class="d-screen-body">
        <div style="max-width:1060px;margin:0 auto;width:100%">

          <!-- Search -->
          <div style="position:relative;margin-bottom:22px">
            <svg style="position:absolute;left:14px;top:50%;transform:translateY(-50%);color:var(--muted-foreground)" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
            <input
              v-model="searchQuery"
              :placeholder="t('people.search')"
              style="width:100%;height:42px;padding-left:42px;padding-right:16px;border-radius:13px;border:1px solid var(--input);background:var(--card);font-size:14px;outline:none;color:var(--foreground)"
              class="focus-ring"
            />
          </div>

          <!-- Reconnect section -->
          <template v-if="!searchQuery && needsReconnect.length">
            <div style="display:flex;align-items:center;gap:8px;margin-bottom:13px">
              <h3 class="d-sec-title">{{ t('people.reconnect') }}</h3>
              <span class="d-count-pill">{{ needsReconnect.length }}</span>
            </div>
            <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:10px;margin-bottom:28px">
              <div
                v-for="c in needsReconnect.slice(0,6)"
                :key="c.id"
                class="d-person-card d-person-card--warn"
                @click="openContact(c)"
              >
                <UiAvatar :name="c.name" :color="c.color" size="md" />
                <div style="flex:1;min-width:0">
                  <div style="font-size:14.5px;font-weight:600;margin-bottom:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{ c.name }}</div>
                  <div style="font-size:12px;color:var(--amber-fg,#b45309);font-weight:500">{{ t('people.last') }} {{ daysSince(c.lastContactDate) ?? t('common.never') }}</div>
                </div>
                <button
                  class="d-check-btn"
                  @click.stop="contactsStore.markContacted(c.id)"
                  :title="t('people.mark_contacted')"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>
                </button>
              </div>
            </div>
          </template>

          <!-- All / results section -->
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:13px">
            <h3 class="d-sec-title">{{ searchQuery ? t('people.results') : t('people.all') }}</h3>
            <span class="d-count-pill">{{ filtered.length }}</span>
          </div>

          <!-- Empty state -->
          <div v-if="!filtered.length" style="text-align:center;padding:60px 0">
            <p style="font-size:44px;margin-bottom:12px">👥</p>
            <p style="font-weight:700;font-size:16px;margin-bottom:6px">{{ searchQuery ? t('people.no_matches') : t('people.no_contacts_yet') }}</p>
            <button v-if="!searchQuery" class="d-btn-primary" style="margin:16px auto 0" @click="showAddModal = true">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>
              {{ t('people.add_someone') }}
            </button>
          </div>

          <!-- People grid -->
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px">
            <div
              v-for="c in filtered"
              :key="c.id"
              class="d-person-card"
              @click="openContact(c)"
            >
              <UiAvatar :name="c.name" :color="c.color" size="md" />
              <div style="flex:1;min-width:0">
                <div style="font-size:14.5px;font-weight:600;margin-bottom:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{ c.name }}</div>
                <div style="font-size:12px;color:var(--muted-foreground);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                  {{ t(`people.relationships.${c.relationship}`, c.relationship) }}<span v-if="c.company"> · {{ c.company }}</span>
                </div>
              </div>
              <div v-if="c.lastContactDate" style="font-size:11.5px;color:var(--muted-foreground);flex-shrink:0;text-align:right">
                {{ daysSince(c.lastContactDate) }}
              </div>
            </div>
          </div>

        </div>
      </div>
    </div>
  </template>

  <!-- ═══════════════════════════════════════════════════════
       MOBILE
       ═══════════════════════════════════════════════════════ -->
  <template v-else>
    <div class="pb-nav">

      <!-- Sticky header -->
      <div
        class="sticky top-0 z-30 px-[18px]"
        style="padding-top:calc(8px + env(safe-area-inset-top));padding-bottom:14px;
               background:color-mix(in oklab,var(--background) 92%,transparent);
               backdrop-filter:blur(12px)"
      >
        <div class="flex items-center gap-3 mb-3">
          <div class="flex-1">
            <div class="text-[12.5px] font-semibold text-primary tracking-[.02em] mb-0.5">
              {{ filtered.length }} {{ t('people.title').toLowerCase() }}
            </div>
            <h1 class="text-[26px] font-extrabold tracking-tight leading-none" style="letter-spacing:-.02em">
              {{ t('people.title') }}
            </h1>
          </div>
          <button class="w-9 h-9 rounded-[11px] grid place-items-center text-muted-foreground border border-border" @click="showAddModal = true">
            <UserPlus :size="17" />
          </button>
        </div>
        <div class="relative">
          <Search :size="15" class="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <UiInput v-model="searchQuery" :placeholder="t('people.search')" class="pl-9 h-9 rounded-[13px] bg-card" />
        </div>
      </div>

      <div class="px-[18px] pt-3">

        <!-- Reconnect -->
        <template v-if="!searchQuery && needsReconnect.length">
          <UiSectionHeader :count="needsReconnect.length" class="mb-[11px]">
            {{ t('people.reconnect') }}
          </UiSectionHeader>
          <div class="flex flex-col gap-[9px] mb-5">
            <div
              v-for="(c, i) in needsReconnect.slice(0,5)"
              :key="c.id"
              class="flex items-center gap-3 px-3 py-2.5 rounded-[20px] border cursor-pointer"
              :style="`background:color-mix(in oklab,var(--warning,#f59e0b) 8%,var(--card));border-color:color-mix(in oklab,var(--warning,#f59e0b) 30%,transparent);box-shadow:var(--shadow-card);animation:pop-in .35s ${i*0.04}s both`"
              @click="openContact(c)"
            >
              <UiAvatar :name="c.name" :color="c.color" size="sm" />
              <div class="flex-1 min-w-0">
                <p class="text-sm font-semibold truncate">{{ c.name }}</p>
                <p class="text-xs font-medium" style="color:var(--warning,#b45309)">{{ t('people.last') }} {{ daysSince(c.lastContactDate) ?? t('common.never') }}</p>
              </div>
              <button
                class="shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-white transition-opacity hover:opacity-80"
                style="background:var(--warning,#f59e0b)"
                @click.stop="contactsStore.markContacted(c.id)"
              >
                <Check :size="13" />
              </button>
            </div>
          </div>
        </template>

        <!-- All people -->
        <UiSectionHeader :count="filtered.length" class="mb-[11px]">
          {{ searchQuery ? t('people.results') : t('people.all') }}
        </UiSectionHeader>

        <div v-if="!filtered.length" class="text-center py-12">
          <p class="text-4xl mb-3">👥</p>
          <p class="text-sm text-muted-foreground mb-4">{{ searchQuery ? t('people.no_matches') : t('people.no_contacts_yet') }}</p>
          <UiButton v-if="!searchQuery" size="sm" variant="outline" @click="showAddModal = true">{{ t('people.add_someone') }}</UiButton>
        </div>

        <div class="flex flex-col gap-[9px]">
          <div
            v-for="(c, i) in filtered"
            :key="c.id"
            class="flex items-center gap-3 px-[14px] py-3 bg-card rounded-[20px] border border-border cursor-pointer active:bg-muted"
            :style="`box-shadow: var(--shadow-card); animation: pop-in .35s ${i * 0.04}s both`"
            @click="openContact(c)"
          >
            <UiAvatar :name="c.name" :color="c.color" size="md" />
            <div class="flex-1 min-w-0">
              <p class="text-[14.5px] font-semibold truncate">{{ c.name }}</p>
              <p class="text-xs text-muted-foreground truncate">
                {{ t(`people.relationships.${c.relationship}`, c.relationship) }}<span v-if="c.company"> · {{ c.company }}</span>
              </p>
            </div>
            <div v-if="c.lastContactDate" class="shrink-0 text-right">
              <p class="text-xs text-muted-foreground">{{ daysSince(c.lastContactDate) }}</p>
            </div>
          </div>
        </div>

        <div class="h-6" />
      </div>
    </div>
  </template>

  <!-- ═══ Add contact modal ════════════════════════════════════════════════════ -->
  <UiModal :title="t('people.add_person')" :show="showAddModal" @close="showAddModal = false; resetForm()">
    <div class="space-y-3">
      <UiInput v-model="form.name" :placeholder="t('people.name')" class="h-11 text-base font-medium" />

      <!-- Relationship chips -->
      <div>
        <label class="text-xs font-medium text-muted-foreground mb-2 block">{{ t('people.relationship') }}</label>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="rel in RELATIONSHIPS"
            :key="rel"
            class="inline-flex items-center h-8 rounded-full px-3 text-xs font-medium border transition-colors"
            :class="form.relationship === rel
              ? 'bg-primary text-primary-foreground border-primary'
              : 'bg-secondary text-secondary-foreground border-transparent hover:bg-muted'"
            @click="form.relationship = rel"
          >{{ t(`people.relationships.${rel}`) }}</button>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-2">
        <div>
          <label class="text-xs font-medium text-muted-foreground mb-1 block">{{ t('people.company') }}</label>
          <UiInput v-model="form.company" :placeholder="t('people.company')" />
        </div>
        <div>
          <label class="text-xs font-medium text-muted-foreground mb-1 block">{{ t('people.role') }}</label>
          <UiInput v-model="form.role" :placeholder="t('people.role')" />
        </div>
      </div>
      <div>
        <label class="text-xs font-medium text-muted-foreground mb-1 block">{{ t('people.email') }}</label>
        <UiInput v-model="form.email" type="email" placeholder="email@example.com" />
      </div>
      <div>
        <label class="text-xs font-medium text-muted-foreground mb-1 block">{{ t('people.last_contact') }}</label>
        <UiInput v-model="form.lastContactDate" type="date" />
      </div>
      <div>
        <label class="text-xs font-medium text-muted-foreground mb-1 block">{{ t('people.tags') }}</label>
        <UiInput v-model="form.tags" placeholder="work, vc, advisor" />
      </div>
    </div>
    <template #footer>
      <UiButton class="flex-1 h-10" :disabled="!form.name.trim()" @click="saveContact">
        {{ t('people.add_person') }}
      </UiButton>
    </template>
  </UiModal>

  <!-- ═══ Contact detail modal ═════════════════════════════════════════════════ -->
  <UiModal
    v-if="selectedContact"
    :title="selectedContact.name"
    :show="showDetailModal"
    @close="showDetailModal = false"
  >
    <div class="space-y-4">
      <!-- Avatar + meta -->
      <div class="flex items-center gap-4">
        <UiAvatar :name="selectedContact.name" :color="selectedContact.color" size="lg" />
        <div>
          <p class="text-sm font-semibold">
            {{ t(`people.relationships.${selectedContact.relationship}`) }}
            <span v-if="selectedContact.company"> · {{ selectedContact.company }}</span>
          </p>
          <p v-if="selectedContact.role" class="text-xs text-muted-foreground">{{ selectedContact.role }}</p>
        </div>
      </div>

      <!-- Contact links -->
      <div class="flex flex-col gap-2">
        <a v-if="selectedContact.email" :href="`mailto:${selectedContact.email}`"
          class="inline-flex items-center gap-2 text-sm text-primary font-medium">
          <Mail :size="14" /> {{ selectedContact.email }}
        </a>
        <a v-if="selectedContact.phone" :href="`tel:${selectedContact.phone}`"
          class="inline-flex items-center gap-2 text-sm text-primary font-medium">
          <Phone :size="14" /> {{ selectedContact.phone }}
        </a>
        <p v-if="selectedContact.lastContactDate" class="text-xs text-muted-foreground">
          {{ t('people.last_contact_label') }} {{ daysSince(selectedContact.lastContactDate) }}
        </p>
      </div>

      <!-- Notes -->
      <div>
        <label class="text-xs font-medium text-muted-foreground mb-2 block">
          {{ t('people.notes') }} ({{ selectedContact.notes.length }})
        </label>
        <div class="flex gap-2 mb-3">
          <UiInput v-model="noteInput" :placeholder="t('people.add_note')" class="flex-1 h-9" @keyup.enter="addNote" />
          <UiButton size="sm" :disabled="!noteInput.trim()" @click="addNote">
            <Check :size="14" />
          </UiButton>
        </div>
        <div class="flex flex-col gap-2 max-h-48 overflow-y-auto">
          <div
            v-for="note in selectedContact.notes"
            :key="note.id"
            class="flex items-start gap-2 rounded-xl bg-secondary px-3 py-2.5"
          >
            <div class="flex-1 min-w-0">
              <p class="text-sm leading-snug">{{ note.content }}</p>
              <p class="text-xs text-muted-foreground mt-1">{{ new Date(note.createdAt).toLocaleDateString() }}</p>
            </div>
            <button class="shrink-0 text-muted-foreground hover:text-destructive transition-colors mt-0.5"
              @click="contactsStore.removeNote(selectedContact!.id, note.id)">
              <Trash2 :size="13" />
            </button>
          </div>
        </div>
      </div>
    </div>

    <template #footer>
      <UiButton
        variant="ghost"
        size="sm"
        class="text-destructive hover:text-destructive hover:bg-destructive/10"
        @click="contactsStore.remove(selectedContact.id); showDetailModal = false"
      >{{ t('common.delete') }}</UiButton>
      <UiButton class="flex-1 h-10" @click="contactsStore.markContacted(selectedContact.id); showDetailModal = false">
        <Check :size="14" class="mr-1.5" />{{ t('people.mark_contacted') }}
      </UiButton>
    </template>
  </UiModal>

</template>

<style scoped>
.d-screen-wrap { display:flex;flex-direction:column;height:100%;overflow:hidden }
.d-screen-header { padding:26px 38px 0;flex-shrink:0 }
.d-screen-header-inner { margin:0 auto;width:100%;display:flex;align-items:flex-end;gap:16px }
.d-subtitle { font-size:13px;font-weight:600;color:var(--primary);letter-spacing:.02em;margin-bottom:4px }
.d-title { margin:0;font-size:30px;font-weight:800;letter-spacing:-.025em;line-height:1.05 }
.d-screen-body { flex:1;min-height:0;overflow-y:auto;padding:22px 38px 44px }
.d-btn-primary {
  display:flex;align-items:center;gap:10px;padding:12px 18px;border-radius:13px;
  background:var(--primary);color:var(--primary-foreground);
  font-size:15px;font-weight:600;white-space:nowrap;flex-shrink:0;transition:opacity .15s
}
.d-btn-primary:hover { opacity:.88 }
.d-sec-title { margin:0;font-size:14px;font-weight:700;letter-spacing:.02em;color:var(--foreground) }
.d-count-pill {
  font-size:12px;font-weight:700;color:var(--muted-foreground);
  background:var(--secondary);border-radius:99px;padding:2px 9px;border:1px solid var(--border)
}
.d-person-card {
  display:flex;align-items:center;gap:13px;padding:14px 16px;
  background:var(--card);border:1px solid var(--border);
  border-radius:var(--radius-card,20px);box-shadow:var(--shadow-card);
  cursor:pointer;transition:border-color .15s
}
.d-person-card:hover { border-color:var(--input) }
.d-person-card--warn {
  background:color-mix(in oklab,var(--warning,#f59e0b) 8%,var(--card));
  border-color:color-mix(in oklab,var(--warning,#f59e0b) 30%,transparent)
}
.d-check-btn {
  width:30px;height:30px;border-radius:99px;display:grid;place-items:center;
  color:white;background:var(--warning,#f59e0b);flex-shrink:0;transition:opacity .15s
}
.d-check-btn:hover { opacity:.8 }
.focus-ring:focus { outline:2px solid var(--primary);outline-offset:1px }
</style>
