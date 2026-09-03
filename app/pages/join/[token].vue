<script setup lang="ts">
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
    navigateTo(`/auth?next=/join/${token.value}`)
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
      <div v-if="error" class="text-center space-y-4">
        <div class="w-16 h-16 rounded-full bg-destructive/10 flex items-center justify-center mx-auto text-3xl">❌</div>
        <h1 class="text-xl font-bold">{{ t('join.invalid_title') }}</h1>
        <p class="text-sm text-muted-foreground">{{ t('join.invalid_desc') }}</p>
        <UiButton @click="navigateTo('/')">{{ t('common.back') }}</UiButton>
      </div>

      <!-- Invite card -->
      <div v-else-if="invite" class="bg-card border border-border rounded-[var(--radius-card)] shadow-[var(--shadow-pop)] p-6 space-y-5">

        <!-- Project badge -->
        <div class="flex flex-col items-center gap-3 text-center">
          <div
            class="w-16 h-16 rounded-2xl flex items-center justify-center text-4xl"
            :style="`background: color-mix(in oklab, ${invite.projectColor} 18%, var(--card)); border: 1px solid color-mix(in oklab, ${invite.projectColor} 28%, transparent)`"
          >{{ invite.projectIcon }}</div>
          <div>
            <h1 class="text-xl font-extrabold tracking-tight">{{ invite.projectName }}</h1>
            <p class="text-sm text-muted-foreground mt-0.5">
              {{ t('join.invited_by', { name: invite.ownerName }) }}
            </p>
          </div>
        </div>

        <!-- Permission description -->
        <div
          class="flex items-center gap-3 px-4 py-3 rounded-xl"
          :style="`background: color-mix(in oklab, ${invite.projectColor} 8%, var(--secondary))`"
        >
          <svg v-if="invite.permission === 'edit'" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0">
            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
          </svg>
          <svg v-else xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0">
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>
          </svg>
          <p class="text-sm font-medium">{{ t(`join.permission_desc.${invite.permission}`) }}</p>
        </div>

        <!-- Success state -->
        <div v-if="done" class="flex flex-col items-center gap-2 py-2 text-center">
          <div class="w-10 h-10 rounded-full bg-green-500/15 flex items-center justify-center">
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#22c55e" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
          </div>
          <p class="text-sm font-semibold text-green-600 dark:text-green-400">{{ t('join.success') }}</p>
        </div>

        <!-- CTA button -->
        <UiButton
          v-else
          class="w-full"
          :disabled="accepting"
          @click="accept"
        >
          <span v-if="accepting" class="spinner mr-2" style="width:14px;height:14px;border-width:2px;border-top-color:white;" />
          {{ loggedIn ? t('join.accept') : t('join.sign_in') }}
        </UiButton>

        <!-- Footer note -->
        <p v-if="!loggedIn" class="text-xs text-muted-foreground text-center">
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
