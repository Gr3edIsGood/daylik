<script setup lang="ts">
import { Check } from '@lucide/vue'
import manifest from '~/lib/recognizer/manifest.json'

/**
 * Licenses of the open-source components Daylik distributes to the browser,
 * with the notices and source links their licenses require (GPLv3 §4, §6(d),
 * MIT). Public for everyone, signed in or not. Background and the reasoning
 * behind the structure: docs/legal/tinyasr-licensing.md.
 */
definePageMeta({ layout: false })

const { t, locale, setLocale } = useI18n()
useTheme()
useHead({
  title: computed(() => `${t('licenses.title')} — Daylik`),
  link: [{ rel: 'canonical', href: 'https://dayliker.com/licenses' }],
})

const { files } = manifest
const asr = (name: string) => `/asr/${manifest.version}/${name}`
const upstreamTree = `${manifest.repository}/tree/${manifest.commit}`

const tinyasrFiles = [files.wasm, files.wasmRelaxed, files.model]
const tinyasrSources = computed(() => [
  { href: asr(manifest.sourceMirror.name), label: t('licenses.source_mirror') },
  { href: upstreamTree, label: t('licenses.source_upstream') },
  { href: `${manifest.repository}/blob/${manifest.commit}/web/build.sh`, label: t('licenses.source_build') },
  { href: manifest.modelSource.checkpoint, label: t('licenses.source_checkpoint') },
  { href: manifest.modelSource.training, label: t('licenses.source_training') },
])
</script>

<template>
  <div class="min-h-screen bg-background text-foreground">
    <header class="sticky top-0 z-20 border-b border-border/60 bg-background/80 backdrop-blur-xl">
      <div class="mx-auto flex h-[70px] w-full max-w-[760px] items-center gap-4 px-6">
        <NuxtLink to="/" class="flex items-center gap-2.5 text-xl font-extrabold tracking-[-0.03em]">
          <span class="grid size-[30px] place-items-center rounded-[9px] bg-primary text-primary-foreground shadow-[var(--shadow-card)]">
            <Check :size="17" :stroke-width="3" />
          </span>
          Daylik
        </NuxtLink>
        <div class="ml-auto flex gap-1 rounded-xl border border-border bg-card p-1">
          <button
            v-for="code in (['en', 'ru'] as const)"
            :key="code"
            class="rounded-lg px-2.5 py-1 text-sm font-medium uppercase transition-colors"
            :class="locale === code ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'"
            @click="setLocale(code)"
          >{{ code }}</button>
        </div>
      </div>
    </header>

    <main class="mx-auto w-full max-w-[760px] space-y-10 px-6 py-10 text-[15px] leading-[1.65]">
      <div class="space-y-3">
        <h1 class="text-[32px] font-extrabold leading-tight tracking-[-0.03em]">{{ t('licenses.title') }}</h1>
        <p class="text-muted-foreground">{{ t('licenses.intro') }}</p>
        <p class="text-muted-foreground">{{ t('licenses.warranty') }}</p>
      </div>

      <!-- Daylik speech recognizer: the GPL program Daylik wrote around TinyASR -->
      <section class="space-y-3">
        <h2 class="text-xl font-bold tracking-[-0.02em]">{{ t('licenses.recognizer_title') }}</h2>
        <p>{{ t('licenses.recognizer_body') }}</p>
        <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt class="text-muted-foreground">{{ t('licenses.copyright') }}</dt>
          <dd>© 2026 {{ t('licenses.daylik_authors') }}</dd>
          <dt class="text-muted-foreground">{{ t('licenses.license') }}</dt>
          <dd><a :href="asr(files.license.name)" class="text-primary underline">GNU GPL v3 {{ t('licenses.or_later') }}</a></dd>
          <dt class="text-muted-foreground">{{ t('licenses.source') }}</dt>
          <dd><a href="/oss/daylik-recognizer-src.tar.gz" class="text-primary underline">daylik-recognizer-src.tar.gz</a></dd>
        </dl>
      </section>

      <section class="space-y-3">
        <h2 class="text-xl font-bold tracking-[-0.02em]">TinyASR</h2>
        <p>{{ t('licenses.tinyasr_body', { commit: manifest.version }) }}</p>
        <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt class="text-muted-foreground">{{ t('licenses.copyright') }}</dt>
          <dd>© Dmytro Karaush (<a href="https://github.com/dkaraush" class="text-primary underline">dkaraush</a>) {{ t('licenses.and_contributors') }}</dd>
          <dt class="text-muted-foreground">{{ t('licenses.license') }}</dt>
          <dd><a :href="asr(files.license.name)" class="text-primary underline">GNU GPL v3 {{ t('licenses.or_later') }}</a></dd>
          <dt class="text-muted-foreground">{{ t('licenses.project') }}</dt>
          <dd class="break-all"><a :href="manifest.repository" class="text-primary underline">{{ manifest.repository }}</a></dd>
        </dl>
        <h3 class="pt-2 text-sm font-semibold">{{ t('licenses.files') }}</h3>
        <ul class="space-y-1 text-xs">
          <li v-for="file in tinyasrFiles" :key="file.name" class="break-all">
            <code class="font-semibold">{{ file.name }}</code> · SHA-256 <code class="text-muted-foreground">{{ file.sha256 }}</code>
          </li>
        </ul>
        <h3 class="pt-2 text-sm font-semibold">{{ t('licenses.source') }}</h3>
        <ul class="list-disc space-y-1 pl-5 text-sm">
          <li v-for="src in tinyasrSources" :key="src.href">
            <a :href="src.href" class="text-primary underline">{{ src.label }}</a>
          </li>
        </ul>
        <p class="text-sm text-muted-foreground">{{ t('licenses.source_promise') }}</p>
      </section>

      <section class="space-y-3">
        <h2 class="text-xl font-bold tracking-[-0.02em]">Silero VAD</h2>
        <p>{{ t('licenses.silero_body') }}</p>
        <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt class="text-muted-foreground">{{ t('licenses.copyright') }}</dt>
          <dd>Copyright (c) 2020-present Silero Team</dd>
          <dt class="text-muted-foreground">{{ t('licenses.license') }}</dt>
          <dd><a :href="asr(files.sileroLicense.name)" class="text-primary underline">MIT</a></dd>
          <dt class="text-muted-foreground">{{ t('licenses.project') }}</dt>
          <dd><a href="https://github.com/snakers4/silero-vad" class="text-primary underline">github.com/snakers4/silero-vad</a></dd>
        </dl>
      </section>

      <section class="space-y-3">
        <h2 class="text-xl font-bold tracking-[-0.02em]">{{ t('licenses.rust_title') }}</h2>
        <p>{{ t('licenses.rust_body') }}</p>
        <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt class="text-muted-foreground">{{ t('licenses.copyright') }}</dt>
          <dd>Copyright (c) The Rust Project Contributors</dd>
          <dt class="text-muted-foreground">{{ t('licenses.license') }}</dt>
          <dd><a :href="asr(files.rustLicense.name)" class="text-primary underline">MIT</a> {{ t('licenses.or') }} Apache-2.0</dd>
        </dl>
      </section>

      <section class="space-y-3">
        <h2 class="text-xl font-bold tracking-[-0.02em]">{{ t('licenses.data_title') }}</h2>
        <p>
          {{ t('licenses.data_body') }}
          <a href="https://creativecommons.org/licenses/by/3.0/" class="text-primary underline">CC BY 3.0</a>.
          <a href="https://huggingface.co/datasets/espnet/yodas3" class="text-primary underline">{{ t('licenses.data_card') }}</a>.
        </p>
        <p class="text-sm text-muted-foreground">
          Chen W., Takamichi S., Shiota S., Fukayama S., Cornell S., Watanabe S. «YODAS v3: Over 1 Million Hours of
          High-Bandwidth, Stereophonic, Multilingual Speech». Interspeech 2026, doi:10.21437/Interspeech.2026-386.
        </p>
      </section>

      <p class="border-t border-border pt-6 text-sm text-muted-foreground">
        {{ t('licenses.notice_file') }}
        <a :href="asr('NOTICE.txt')" class="text-primary underline">NOTICE.txt</a>
      </p>
    </main>
  </div>
</template>
