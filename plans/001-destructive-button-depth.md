# 001 — Согласовать красные кнопки удаления с цветом выступа

- **Status**: DONE (проверено в браузере 2026-11-17)
- **Commit**: fe3cae3
- **Severity**: MEDIUM
- **Category**: Cohesion & tokens
- **Estimated scope**: 2 Vue-файла, две замены props/classes; PWA revision при отдельной поставке.

## Problem

В `app/components/finance/AccountModal.vue:136–140` и `app/components/finance/CategoryModal.vue:178–182` кнопка перекрашена, но variant остаётся default:

```vue
<UiButton
  size="sm"
  class="flex-1 h-10 bg-destructive text-white hover:bg-destructive/90"
  @click="remove"
>{{ t('common.delete') }}</UiButton>
```

`app/components/ui/button/Button.vue:24` задаёт `:data-variant="variant ?? 'default'"`. Поэтому правило `app/assets/css/globals.css:237–239` применяет акцентный, а не destructive-выступ:

```css
.btn-press[data-variant="default"]:not(:disabled),
.d-btn-primary:not(:disabled) {
  box-shadow: 0 var(--btn-press-depth, 0px) 0 0 var(--accent-press);
}
```

При синем акценте красная кнопка получает синюю подошву. Это вывод по каскаду, не визуально подтверждённая оценка: при подготовке плана localhost:3333 и :3000 были недоступны.

## Target

В обоих местах:

```vue
<UiButton
  variant="destructive"
  size="sm"
  class="flex-1 h-10 text-white"
  @click="remove"
>{{ t('common.delete') }}</UiButton>
```

Белый текст сохранить явно: существующее оформление его требует. Не добавлять отдельный token text-destructive-foreground в рамках этой задачи.

Использовать существующее правило `globals.css:243–245`: выступ `oklch(0.44 0.18 25)`, глубина `var(--btn-press-depth, 0px)`. При нажатии оставить существующее смещение и снятие выступа. Не менять длительности: сейчас transform/box-shadow 70ms ease, цвета/opacity 150ms ease; это не план переосмысления механики.

## Repo conventions to follow

`app/components/ui/button/index.ts:12–13` уже содержит destructive-вариант:

```ts
destructive:
  "bg-destructive text-destructive-foreground hover:bg-destructive/90",
```

`Button.vue` передаёт variant и в cva, и в data-attribute. Использовать этот механизм, а не новый CSS. `useUiPreset.ts:27,37,47,57`: default/nova — 3px, sharp/mono — 0px; плоские пресеты намеренны.

## Steps

1. В AccountModal.vue заменить только props/classes подтверждающей кнопки удаления на Target. Не менять первую кнопку, открывающую подтверждение.
2. Сделать ту же замену в CategoryModal.vue.
3. Если это отдельная поставка, увеличить числовой суффикс текущего `const CACHE` в `public/sw.js:5` на один. На исходном commit это `daylik-v3` → `daylik-v4`. Если несколько выбранных планов поставляются вместе, сделать один общий bump после всех изменений; не откатывать уже увеличенную revision.

## Boundaries

- Не менять обработчики remove, API, подтверждение, текст, i18n, геометрию footer или другие кнопки.
- Не менять глобальную палитру, глубину пресетов, disabled-поведение или focus-индикатор.
- Не добавлять зависимости и не менять тесты/проверочные материалы ради прохождения проверок.
- При смысловом расхождении исходников с приведёнными фрагментами остановиться и сообщить о drift. Смещение номеров строк после других выбранных планов допустимо.

## Verification

- **Mechanical**: после завершения всех выбранных планов один раз выполнить `pnpm build`; ожидается exit 0. Не запускать сборку отдельно после каждого плана при общей поставке.
- **Runtime**: переиспользовать работающий сервер либо выполнить `pnpm dev`; ожидается приложение на http://localhost:3333. Если сервер не запускается, сообщить ошибку, не считать визуальную проверку выполненной.
- Войти обычным способом, открыть `/finance`, настройки счёта, затем подтверждение удаления. Ничего не удалять. Повторить для категории.
- Выбрать кнопку в Elements и выполнить в консоли: `({ variant: $0.dataset.variant, shadow: getComputedStyle($0).boxShadow, color: getComputedStyle($0).color })`. Ожидается variant `destructive`, красный выступ и белый текст в default/nova.
- **Feel check**: проверить blue и green accent, light/dark, default/nova и sharp/mono. Выступ красный независимо от акцента; в плоских пресетах он не выступает за кнопку.
- В DevTools замедлить CSS transitions до 10%, удержать кнопку мышью и отпустить вне её, чтобы не выполнить remove. Выступ исчезает при нажатии и возвращается без смены оттенка. Проверить реальным touch без выполнения удаления.
- В Rendering включить prefers-reduced-motion: reduce: нет вертикального движения, цветовой feedback сохраняется.
- **Done when**: обе подтверждающие кнопки имеют destructive variant, согласованный красный выступ и прежнее функциональное поведение; проверка выполнена без удаления пользовательских данных.
