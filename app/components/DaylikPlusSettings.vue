<script setup lang="ts">
import {
  PLUS_API, PLUS_LIMITS, type AccountExportResponse, type BillingCancelResponse,
  type BillingCheckoutRequest, type BillingCheckoutResponse, type BillingCurrency, type PlusStatusResponse,
} from '#shared/plus'
import { clearPlusPayment, markPlusPayment, pendingPlusPayment } from '~/lib/plusPayment'

const emit = defineEmits<{ restored: [] }>()
const { t, locale } = useI18n()
const { formatDateTime } = useDate()
const status = shallowRef<PlusStatusResponse>()
const statusError = ref(false)
const email = ref('')
const currency = ref<BillingCurrency>('RUB')
const billingBusy = ref(false)
const billingError = ref('')
const cancelOpen = ref(false)
const exportBusy = ref(false)
const exportError = ref(false)
const payment = ref<'waiting' | 'unconfirmed' | 'confirmed' | null>(null)
const emailId = useId()
const currencyId = useId()
const titleId = useId()
const cancelTitleId = useId()
const cancelButton = ref<{ $el: HTMLElement } | null>(null)
const keepButton = ref<{ $el: HTMLElement } | null>(null)
const title = ref<HTMLElement | null>(null)
const lifetime = new AbortController()
const trialDays = PLUS_LIMITS.trialMs / 86_400_000
const endLine = computed(() => {
  const s = status.value
  if (!s || s.state === 'expired') return null
  if (s.state === 'active' && s.periodEndsAt) return t('plus.renews_at', { date: formatDateTime(s.periodEndsAt) })
  return s.accessEndsAt ? t('plus.access_until', { date: formatDateTime(s.accessEndsAt) }) : null
})

function price(code: BillingCurrency) {
  return new Intl.NumberFormat(locale.value, { style: 'currency', currency: code, maximumFractionDigits: 0 })
    .format(PLUS_LIMITS.monthlyPrices[code])
}

async function readStatus(timeout = 5_000) {
  const next = await $fetch<PlusStatusResponse>(PLUS_API.status.path, {
    method: PLUS_API.status.method, signal: lifetime.signal, timeout, retry: 0,
  })
  if (!lifetime.signal.aborted) status.value = next
  return next
}

async function loadStatus() {
  statusError.value = false
  try { await readStatus() }
  catch { if (!lifetime.signal.aborted) statusError.value = true }
}

async function confirmPayment() {
  if (payment.value === 'waiting' || payment.value === 'confirmed') return
  payment.value = 'waiting'
  statusError.value = false
  const deadline = Date.now() + 60_000
  while (!lifetime.signal.aborted && Date.now() < deadline) {
    try {
      const next = await readStatus(Math.min(5_000, deadline - Date.now()))
      if (lifetime.signal.aborted) return
      if (!next.enabled || next.state === 'active') {
        payment.value = next.enabled ? 'confirmed' : null
        break
      }
    }
    catch { /* Keep checking until the deadline, including after a transient network error. */ }
    const delay = Math.min(2_000, deadline - Date.now())
    if (!lifetime.signal.aborted && delay > 0) await new Promise(resolve => setTimeout(resolve, delay))
  }
  if (lifetime.signal.aborted) return
  if (payment.value === 'waiting') payment.value = 'unconfirmed'
  // Whether the payment was confirmed or the wait ran out, the marker has served its purpose.
  clearPlusPayment()
}

onMounted(() => (pendingPlusPayment() ? confirmPayment() : loadStatus()))
onBeforeUnmount(() => lifetime.abort())

function showBillingError(err: unknown) {
  const code = (err as { data?: { message?: string } } | null)?.data?.message
  billingError.value = code === 'billing_invalid_request' ? 'plus.invalid_email'
    : code === 'billing_checkout_pending' ? 'plus.checkout_pending'
    : code === 'billing_subscription_active' ? 'plus.subscription_active'
    : 'plus.billing_error'
  if (code === 'billing_subscription_active') void loadStatus()
}

async function checkout() {
  if (billingBusy.value || payment.value === 'waiting') return
  billingBusy.value = true
  billingError.value = ''
  try {
    const { paymentId, paymentUrl } = await $fetch<BillingCheckoutResponse>(PLUS_API.checkout.path, {
      method: PLUS_API.checkout.method,
      body: { email: email.value.trim(), currency: currency.value } satisfies BillingCheckoutRequest,
    })
    markPlusPayment(paymentId)
    await navigateTo(paymentUrl, { external: true })
  }
  catch (err) { showBillingError(err) }
  finally { billingBusy.value = false }
}

function openCancel() {
  billingError.value = ''
  cancelOpen.value = true
  nextTick(() => keepButton.value?.$el.focus())
}

function closeCancel() {
  cancelOpen.value = false
  nextTick(() => cancelButton.value?.$el.focus())
}

async function cancelSubscription() {
  if (billingBusy.value || !cancelOpen.value) return
  payment.value = null
  billingBusy.value = true
  billingError.value = ''
  try {
    const { accessEndsAt } = await $fetch<BillingCancelResponse>(PLUS_API.cancel.path, { method: PLUS_API.cancel.method })
    if (status.value) status.value = { ...status.value, state: 'cancelled', accessEndsAt }
    cancelOpen.value = false
    nextTick(() => title.value?.focus())
    await loadStatus()
  }
  catch (err) { showBillingError(err) }
  finally { billingBusy.value = false }
}

async function exportAccount() {
  if (exportBusy.value) return
  exportBusy.value = true
  exportError.value = false
  try {
    const data = await $fetch<AccountExportResponse>(PLUS_API.export.path, { method: PLUS_API.export.method })
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `daylik-${data.exportedAt.slice(0, 10)}.json`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1_000)
  }
  catch { exportError.value = true }
  finally { exportBusy.value = false }
}
</script>

<template>
  <section v-if="status?.enabled" :aria-labelledby="titleId" class="space-y-3">
    <h3 :id="titleId" ref="title" tabindex="-1" class="section-title outline-none">Daylik+</h3>
    <div class="space-y-3 rounded-xl border border-border bg-card p-3">
      <div class="space-y-1" aria-live="polite">
        <p class="font-semibold">{{ t(`plus.state.${status.state}`) }}</p>
        <p v-if="status.state === 'trial_available'" class="text-sm text-muted-foreground">
          {{ t('plus.trial_hint', { days: trialDays }) }}
        </p>
        <p v-if="endLine" class="text-sm text-muted-foreground">{{ endLine }}</p>
        <p v-if="status.state === 'cancelled'" class="text-sm text-muted-foreground">
          {{ t('plus.resubscribe_after_access') }}
        </p>
        <p v-if="status.state !== 'expired' && status.remaining !== null" class="text-sm">
          {{ t('plus.remaining', { remaining: status.remaining, total: PLUS_LIMITS.assistantTurns }) }}
        </p>
        <p v-if="status.state !== 'expired' && status.resetAt" class="text-sm text-muted-foreground">
          {{ t('plus.reset_at', { date: formatDateTime(status.resetAt) }) }}
        </p>
        <p v-if="payment" class="text-sm" role="status">{{ t(`plus.payment.${payment}`) }}</p>
      </div>
      <UiButton v-if="payment === 'unconfirmed'" variant="outline" class="w-full" @click="confirmPayment">
        {{ t('plus.check_payment') }}
      </UiButton>

      <template v-if="status.billingAvailable">
        <template v-if="status.state === 'active'">
          <div
            v-if="cancelOpen"
            role="group"
            :aria-labelledby="cancelTitleId"
            class="space-y-2 rounded-xl border border-destructive/40 p-3"
            @keydown.esc.stop="closeCancel"
          >
            <p :id="cancelTitleId" class="font-semibold">{{ t('plus.cancel_title') }}</p>
            <p class="text-sm text-muted-foreground">
              {{ t('plus.cancel_hint', { date: status.periodEndsAt ? formatDateTime(status.periodEndsAt) : '—' }) }}
            </p>
            <div class="grid gap-2 sm:grid-cols-2">
              <UiButton ref="keepButton" variant="outline" :disabled="billingBusy" @click="closeCancel">{{ t('plus.keep') }}</UiButton>
              <UiButton variant="destructive" :disabled="billingBusy" @click="cancelSubscription">
                {{ t('plus.confirm_cancel') }}
              </UiButton>
            </div>
          </div>
          <UiButton v-else ref="cancelButton" variant="outline" class="w-full" @click="openCancel">{{ t('plus.cancel') }}</UiButton>
        </template>

        <form v-else-if="status.state !== 'cancelled' && payment !== 'waiting'" class="grid gap-2" @submit.prevent="checkout">
          <label :for="emailId" class="text-sm font-medium">{{ t('plus.email') }}</label>
          <UiInput :id="emailId" v-model="email" class="h-11" type="email" autocomplete="email" autocapitalize="none" required />
          <label :for="currencyId" class="text-sm font-medium">{{ t('plus.currency') }}</label>
          <select :id="currencyId" v-model="currency" class="h-11 w-full rounded-md border border-input bg-background px-3 text-base focus-visible:ring-2 focus-visible:ring-ring">
            <option v-for="code in (['RUB', 'USD'] as const)" :key="code" :value="code">
              {{ t('plus.price', { price: price(code) }) }}
            </option>
          </select>
          <UiButton type="submit" :disabled="billingBusy || payment === 'waiting'">{{ t('plus.pay') }}</UiButton>
        </form>
        <p v-if="billingError" role="alert" class="text-sm text-destructive">{{ t(billingError) }}</p>
      </template>
      <p v-else class="text-sm text-muted-foreground">{{ t('plus.billing_unavailable') }}</p>
    </div>

    <DaylikPlusBackups
      v-if="status.backupsAvailable"
      :state="status.state"
      @restored="emit('restored')"
    />
    <p v-else class="text-sm text-muted-foreground">{{ t('plus.backups_unavailable') }}</p>
  </section>
  <div v-else-if="!status && (payment || statusError)" class="space-y-2">
    <p role="status" class="text-sm text-muted-foreground">
      {{ t(payment ? `plus.payment.${payment}` : 'plus.status_error') }}
    </p>
    <UiButton v-if="payment !== 'waiting'" variant="outline" class="w-full" @click="payment ? confirmPayment() : loadStatus()">
      {{ t('common.try_again') }}
    </UiButton>
  </div>

  <div>
    <p class="section-title mb-3">{{ t('plus.data') }}</p>
    <UiButton variant="outline" class="w-full" :disabled="exportBusy" @click="exportAccount">
      {{ t('plus.export') }}
    </UiButton>
    <p class="mt-2 text-xs text-muted-foreground">{{ t('plus.export_hint') }}</p>
    <p v-if="exportError" role="alert" class="text-sm text-destructive">{{ t('plus.export_error') }}</p>
  </div>
</template>
