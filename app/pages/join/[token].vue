<script setup lang="ts">
import { Check } from '@lucide/vue'
import type { JoinInvite } from '~/types'

definePageMeta({ layout: false })   // full-screen, no nav

const route = useRoute()
const token = computed(() => route.params.token as string)
const { t } = useI18n()

const { loggedIn } = useUserSession()

// ── Fetch invite metadata (public endpoint, no auth needed) ───────────────────
const { data: invite, error } = await useFetch<JoinInvite>(`/api/share/join/${token.value}`)

// ── Accept flow ───────────────────────────────────────────────────────────────
const accepting = ref(false)
const done      = ref(false)

async function accept() {
  if (!loggedIn.value) {
    navigateTo({ path: '/auth', query: { mode: 'register', next: `/join/${token.value}` } })
    return
  }
  accepting.value = true
  try {
    const res = await $fetch<{ ok: boolean; projectId: string; alreadyMember: boolean }>(
      `/api/share/join/${token.value}`,
      { method: 'POST' },
    )
    done.value = true
    await new Promise(r => setTimeout(r, 900))
    navigateTo(`/projects/${res.projectId}`)
  } catch (e: any) {
    if (e?.statusCode === 400) {
      // already own the project
      navigateTo(`/projects/${invite.value?.projectId}`)
    }
  } finally {
    accepting.value = false
  }
}
</script>

<template>
  <div class="min-h-screen flex items-center justify-center bg-background p-6">
    <div class="w-full max-w-sm">

      <!-- Error state -->
      <div v-if="error" class="space-y-4">
        <h1 class="text-title font-semibold">{{ t('join.invalid_title') }}</h1>
        <p class="text-base text-muted-foreground">{{ t('join.invalid_desc') }}</p>
        <UiButton @click="navigateTo('/')">{{ t('common.back') }}</UiButton>
      </div>

      <!-- Invite card -->
      <div v-else-if="invite" class="space-y-5">

        <!-- Project badge -->
        <div>
          <p class="text-muted-foreground">{{ invite.ownerName }} {{ t('join.invited_by') }}</p>
          <h1 class="mt-1 text-title font-semibold [overflow-wrap:anywhere]">{{ invite.projectName }}</h1>
        </div>

        <!-- Permission description -->
        <div class="flex items-center gap-3">
          <svg v-if="invite.permission === 'edit'" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0">
            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
          </svg>
          <svg v-else xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0">
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>
          </svg>
          <p class="text-base">{{ t(`join.permission_desc.${invite.permission}`) }}</p>
        </div>

        <!-- Success state -->
        <p v-if="done" role="status" class="joined flex min-h-10 items-center gap-2 font-semibold text-primary">
          <Check :size="20" aria-hidden="true" />{{ t('join.success') }}
        </p>

        <!-- CTA button -->
        <UiButton
          v-else
          class="w-full"
          :disabled="accepting"
          @click="accept"
        >
          <span v-if="accepting" class="spinner mr-2" style="width:14px;height:14px;border-width:2px;border-top-color:currentColor;" />
          {{ loggedIn ? t('join.accept') : t('join.sign_in') }}
        </UiButton>

        <!-- Footer note -->
        <p v-if="!loggedIn" class="text-xs text-muted-foreground">
          {{ t('join.login_required') }}
        </p>
      </div>

      <!-- Loading -->
      <div v-else class="flex justify-center py-16">
        <span class="spinner" />
      </div>

    </div>
  </div>
</template>

<style scoped>
.joined { animation: pop-in 300ms var(--ease-out); }
</style>
