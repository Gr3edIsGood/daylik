# 004 — Смягчить нажатие микрофона и цветовых кружков, учесть reduced-motion

- **Status**: DONE (проверено в браузере 2026-11-17)
- **Commit**: fe3cae3
- **Severity**: MEDIUM
- **Category**: Physicality & origin; Accessibility
- **Estimated scope**: 3 файла: globals.css (token и общий класс), BottomNav.vue, layouts/default.vue; замена классов на двух местах; PWA revision при отдельной поставке.

## Problem

Два реально подключённых места используют одинаковое сильное нажатие `transition-transform active:scale-90` без reduced-motion:

```vue
<!-- app/components/layout/BottomNav.vue:36–43 — current (центральная кнопка микрофона, 60px) -->
<button
  aria-label="Voice capture"
  class="absolute left-1/2 -translate-x-1/2 -translate-y-[26px] z-10
         w-[60px] h-[60px] rounded-full bg-primary text-primary-foreground
         grid place-items-center transition-transform active:scale-90"
  style="box-shadow: 0 8px 24px color-mix(in oklab, var(--primary) 50%, transparent), 0 0 0 5px var(--background)"
  @click="showVoice = true"
>
```

```vue
<!-- app/layouts/default.vue:228–240 — current (выбор акцента в настройках, 36px) -->
<button
  v-for="ac in ACCENT_COLORS"
  :key="ac.id"
  :aria-label="ac.label"
  :title="ac.label"
  class="w-9 h-9 rounded-full grid place-items-center transition-transform active:scale-90"
  :style="{ … }"
  @click="setAccent(ac.id)"
>
```

`scale(0.90)` выходит за рекомендуемый диапазон press-feedback 0.95–0.98: 60px-кнопка сжимается до 54px. Reduced-motion в `app/assets/css/globals.css:268–270` охватывает только `.btn-press`/`.d-btn-primary`; глобальное правило на строке 267 сокращает animation-duration, но не transitions. Dropped frames не утверждаются: замеров нет.

Исключение: `app/assets/css/main.css:584` (`.voice-mic:active { transform: scale(.9); }`) — мёртвый код. `main.css` не импортируется (`app/assets/css/tailwind.css` импортирует только globals.css; `nuxt.config.ts:166` подключает только tailwind.css), а класс `voice-mic` в `app/` не используется. Не трогать в рамках этого плана.

## Target

Добавить один раз в существующий `:root` в `app/assets/css/globals.css:50–108`:

```css
--ease-out: cubic-bezier(0.23, 1, 0.32, 1);
```

Если этот точный token уже добавлен, переиспользовать его. Если `--ease-out` существует с другим значением, остановиться и сообщить конфликт.

Добавить в globals.css вне `@layer`, сразу после блока `/* Ghost & link: no physical feel */` (заканчивается на строке 265) и перед reduced-motion media queries на строках 267–271:

```css
/* ── Subtle press for round icon buttons (mic FAB, accent swatches) ─────── */
.press-subtle {
  transition: transform 160ms var(--ease-out), opacity 150ms ease;
}
.press-subtle:active {
  transform: scale(0.97);
  opacity: 0.9;
}
@media (prefers-reduced-motion: reduce) {
  .press-subtle { transition: opacity 150ms ease; }
  .press-subtle:active { transform: none; }
}
```

Анимируются только transform и opacity. Press: 160ms с сильной ease-out, scale 0.97; reduced-motion — только opacity 150ms ease. Никакого hover-движения, bounce или glow.

В обоих местах заменить только `transition-transform active:scale-90` на `press-subtle`. Остальные классы, inline style, aria-атрибуты, обработчики и содержимое сохранить.

## Repo conventions to follow

Общая механика кнопок и reduced-motion живёт в `app/assets/css/globals.css:216–271` — нелayered-CSS, на который ссылаются компоненты по имени класса (`.btn-press`). Новый класс следует тому же паттерну, а не дублирует scoped styles в двух файлах.

Центровку микрофона Tailwind 4 задаёт отдельным свойством `translate`, а не `transform`: сохранённый собранный CSS `.output/public/_nuxt/entry.bsCFxwKC.css` содержит `translate:var(--tw-translate-x) var(--tw-translate-y)`. Поэтому `transform: scale(0.97)` не сбрасывает центровку. После изменения проверить это в runtime.

`globals.css:268–270` уже отделяет движение от цветового feedback для reduced-motion; сохранить тот же принцип.

## Steps

1. В globals.css добавить `--ease-out` в существующий `:root` рядом с `--btn-press-depth` (строка 53).
2. В globals.css добавить блок `.press-subtle` из Target в указанное место.
3. В `app/components/layout/BottomNav.vue:40` заменить `transition-transform active:scale-90` на `press-subtle`.
4. В `app/layouts/default.vue:233` заменить `transition-transform active:scale-90` на `press-subtle`.
5. При отдельной поставке увеличить текущий CACHE в `public/sw.js:5` на одну revision (исходно `daylik-v3` → `daylik-v4`). При общей поставке всех планов — один bump после интеграции.

## Boundaries

- Не менять hit target 60px/36px, центровку, -26px offset, тени, кольцо выбранного акцента, safe-area, nav layout и click handlers.
- Не трогать `app/assets/css/main.css` и `app/components/VoiceBubble.vue`: оба не подключены к текущему интерфейсу.
- Не менять другие `active:scale-95` (QuickAmountSheet и т. п.): они уже в допустимом диапазоне.
- Не добавлять задержку открытия voice, обработчики pointer/touch, библиотеки, новые состояния или hover motion.
- Не менять тесты/проверочные материалы ради прохождения проверок.
- При смысловом drift остановиться и сообщить; сдвиг строк после других выбранных планов допустим.

## Verification

- **Mechanical**: `pnpm build`, exit 0. При общей реализации — один запуск после всех выбранных планов.
- **Runtime**: работающий сервер либо `pnpm dev`, http://localhost:3333. Войти обычным способом и выставить viewport 390×844: мобильная навигация видна, desktop breakpoint — 900px.
- Выбрать `button[aria-label="Voice capture"]` в Elements: `const s = getComputedStyle($0); console.log(s.translate, s.transform, s.transitionProperty, s.transitionDuration, s.getPropertyValue('--ease-out'))`. Ожидается прежний translate, transform=none, transitions transform/opacity с 0.16s/0.15s и token `cubic-bezier(0.23, 1, 0.32, 1)`.
- Удержать мышь на микрофоне: scale 0.97, opacity 0.9, центр на прежнем месте. Чтобы не открыть voice, увести указатель с кнопки до отпускания. Быстрые повторные нажатия плавно retarget transition без перезапуска с нуля.
- Открыть настройки, удерживать и отпускать цветовые кружки акцента: тот же тихий отклик; выбор акцента работает как раньше; кольцо выбранного акцента не обрезается.
- **Feel check**: DevTools Animations 10%: обе кнопки сжимаются вокруг центра, микрофон не смещается вниз/вбок, тень не меняется. На обычной скорости отклик тихий, а не резиновый.
- Rendering → prefers-reduced-motion: reduce: удержание меняет только opacity, transform остаётся none, центровка микрофона сохранена. Повторить на реальном touch-устройстве, если доступно; отсутствие device-проверки отметить явно.
- Обычный click: voice открывается сразу, без ожидания 160ms. Не включать запись и не выдавать доступ к микрофону; закрыть voice.
- Проверить light/dark, default/sharp и viewport ≥900px: desktop-навигация не изменилась.
- **Done when**: обе кнопки используют press-subtle (scale 0.97 вместо 0.90), reduced-motion убирает масштаб и сохраняет opacity, положение и функции не изменились; `active:scale-90` в app/ больше не встречается.
