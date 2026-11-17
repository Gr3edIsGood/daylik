# 003 — Сохранить выступ кнопки при disabled и loading

- **Status**: DONE (проверено в браузере 2026-11-17)
- **Commit**: fe3cae3
- **Severity**: MEDIUM
- **Category**: Physicality & origin; state continuity
- **Estimated scope**: 1 CSS-файл, изменение трёх resting-shadow правил; PWA revision при отдельной поставке.

## Problem

`app/assets/css/globals.css:237–252` создаёт resting-выступ только у enabled-кнопки:

```css
.btn-press[data-variant="default"]:not(:disabled),
.d-btn-primary:not(:disabled) {
  box-shadow: 0 var(--btn-press-depth, 0px) 0 0 var(--accent-press);
}

/* Destructive */
.btn-press[data-variant="destructive"]:not(:disabled) {
  box-shadow: 0 var(--btn-press-depth, 0px) 0 0 oklch(0.44 0.18 25);
}

/* Outline / secondary */
.btn-press[data-variant="outline"]:not(:disabled),
.btn-press[data-variant="secondary"]:not(:disabled) {
  box-shadow: 0 var(--btn-press-depth, 0px) 0 0
    color-mix(in oklch, var(--input) 65%, var(--foreground) 35%);
}
```

Потребитель `app/pages/auth.vue:189–194` переключает native disabled во время запроса:

```vue
<UiButton class="w-full h-12 text-base gap-3" :disabled="loading" @click="submit">
  <Loader2 v-if="loading" :size="20" class="animate-spin" />
  <UserPlus v-else-if="mode === 'register'" :size="18" />
  <Lock v-else :size="18" />
  {{ mode === 'register' ? t('auth.register') : t('auth.login') }}
</UiButton>
```

В loading исчезает и возможность взаимодействия, и resting-выступ: объёмная кнопка становится плоской. Изменение следует из CSS; визуальное качество перехода ещё надо проверить на работающем приложении.

## Target

```css
.btn-press[data-variant="default"],
.d-btn-primary {
  box-shadow: 0 var(--btn-press-depth, 0px) 0 0 var(--accent-press);
}

/* Destructive */
.btn-press[data-variant="destructive"] {
  box-shadow: 0 var(--btn-press-depth, 0px) 0 0 oklch(0.44 0.18 25);
}

/* Outline / secondary */
.btn-press[data-variant="outline"],
.btn-press[data-variant="secondary"] {
  box-shadow: 0 var(--btn-press-depth, 0px) 0 0
    color-mix(in oklch, var(--input) 65%, var(--foreground) 35%);
}
```

Удалить :not(:disabled) только у этих resting-shadow селекторов. Все press-селекторы :not(:disabled):active оставить: disabled не смещается и не теряет выступ из-за :active. Ghost/link остаются без выступа. Existing disabled:opacity-50 обеспечивает отличие disabled от enabled.

Сохранить текущие длительности: box-shadow/transform 70ms ease; background-color/color/border-color/opacity 150ms ease. В reduced-motion оставить существующий запрет вертикального движения и цветовой feedback; новые движения не добавляются.

## Repo conventions to follow

`app/composables/useUiPreset.ts:27,37,47,57` задаёт --btn-press-depth: default/nova 3px, sharp/mono 0px. Использовать token без нового состояния глубины. `app/components/ui/button/index.ts:7` уже задаёт disabled:pointer-events-none и disabled:opacity-50. Не переносить disabled-логику в JS и не менять потребителей.

## Steps

1. В globals.css вне @layer заменить только три resting-shadow блока на Target. Сохранить порядок относительно active и ghost/link правил.
2. Не изменять правила на строках 231–234 и 255–258: disabled должен оставаться исключён из press-поведения.
3. При отдельной поставке увеличить текущий числовой суффикс CACHE в public/sw.js:5 на один (на исходном commit daylik-v3 → daylik-v4). При общей поставке — один интеграционный bump, не повторять для каждого плана.

## Boundaries

- Не менять auth, API, форму, длительности, геометрию, theme/preset, кнопочные варианты или размеры спиннера.
- Не делать disabled интерактивным и не заменять native disabled на один aria-disabled.
- Не исправлять здесь поведение as-child aria-disabled: это отдельная задача.
- Не добавлять зависимости и не менять тесты/проверочные материалы ради прохождения проверок.
- При смысловом drift остановиться и сообщить; изменение строк из-за других выбранных планов допустимо.

## Verification

- **Mechanical**: `pnpm build`, ожидается exit 0. Для общей поставки — один запуск после всех выбранных планов.
- **Runtime**: переиспользовать сервер либо `pnpm dev`; ожидается http://localhost:3333.
- В форме новой задачи оставить название пустым: disabled-кнопка должна иметь выступ в default/nova. Заполнить название, затем очистить: степень прозрачности меняется, resting-силуэт сохраняется. Не сохранять задачу.
- Для фактической disabled-кнопки в Elements: `({ disabled: $0.disabled, shadow: getComputedStyle($0).boxShadow, transform: getComputedStyle($0).transform, opacity: getComputedStyle($0).opacity })`. Ожидается disabled=true, выступ 3px в default/nova, transform=none, opacity=0.5.
- **Loading**: на локальном `/auth` через обычный UI отправить вход с заведомо несуществующим тестовым пользователем, НЕ регистрацию. В Network выбрать Slow 3G, наблюдать pending и ошибку. Не менять код/DOM и не создавать пользователя. Выступ сохраняется во время disabled/loading и после ошибки; повторный submit во время pending невозможен. Если такой безопасный сценарий недоступен, сообщить, что loading не проверен.
- **Feel check**: DevTools Animations 10% либо запись экрана: при enabled → disabled и обратно нет исчезновения подошвы. При переходе из нажатого enabled в loading допускается возврат из press-позиции в resting-позицию; недопустимо исчезновение resting-выступа.
- Проверить light/dark, default/nova и sharp/mono; в плоских пресетах ничего не становится объёмным. В reduced-motion нет translateY, opacity feedback сохраняется. На touch disabled не реагирует на удержание.
- **Done when**: native disabled сохраняет resting-выступ, по-прежнему блокирует действие, а enabled press и плоские пресеты не изменились.
