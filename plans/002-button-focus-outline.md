# 002 — Отделить клавиатурный фокус UiButton от тени глубины

- **Status**: DONE (проверено в браузере 2026-11-17)
- **Commit**: fe3cae3
- **Severity**: HIGH
- **Category**: Accessibility
- **Estimated scope**: 1 TS-файл с вариантами кнопки; PWA revision при отдельной поставке.

## Problem

`app/components/ui/button/index.ts:7` содержит общую строку:

```ts
"btn-press inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
```

Tailwind ring реализован через box-shadow. В `app/assets/css/globals.css:237–264` нелayered-правила задают собственный box-shadow; для ghost/link он принудительно none:

```css
.btn-press[data-variant="ghost"]:not(:disabled),
.btn-press[data-variant="link"]:not(:disabled) {
  box-shadow: none !important;
  transform:  none !important;
}
```

Эти правила перекрывают layered Tailwind ring, а outline явно убран. Риск невидимого клавиатурного фокуса следует из CSS-каскада; реальный браузерный сценарий при подготовке не выполнен, поскольку локальное приложение было недоступно.

## Target

Общая строка cva должна стать:

```ts
"btn-press inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
```

Outline: ширина 2px, offset 2px, цвет существующего --ring. Индикатор появляется немедленно, без анимации; сохраняется при нажатии Space и не зависит от box-shadow. Браузерный forced-colors не отключать. Стили :focus-visible распространяются на button и на ссылки через as-child.

## Repo conventions to follow

`app/components/ui/button/Button.vue:21–25` уже централизует все варианты через Primitive и `cn(buttonVariants({ variant, size }), props.class)`. Менять именно общую cva-строку, не копировать focus-стили в страницы. `globals.css:76,128` содержит theme-aware --ring; использовать `outline-ring`, не новый цвет.

## Steps

1. В index.ts удалить только `ring-offset-background`, `focus-visible:outline-none`, `focus-visible:ring-2`, `focus-visible:ring-ring`, `focus-visible:ring-offset-2` из общей строки. Добавить три focus-visible outline-класса из Target.
2. Не менять имя/экспорт buttonVariants, Props или Button.vue. Не трогать существующие box-shadow глубины: outline независим от них.
3. При отдельной поставке увеличить текущий CACHE в public/sw.js:5 на следующую revision (на исходном commit daylik-v3 → daylik-v4). При общей поставке всех планов — один bump после интеграции, не отдельный bump на каждый план.

## Boundaries

- Не менять размеры, easing, глубину, палитру и disabled/loading.
- Не зависеть от внутренних --tw-ring-* и не заменять их самодельной композицией теней.
- Не добавлять обработчики focus/blur или JS-определение клавиатуры.
- Не менять focus-стили `app/components/ui/input/Input.vue:23`, `ui/switch/Switch.vue:25`, `ui/tabs/TabsTrigger.vue:19`, `ui/tabs/TabsContent.vue:15`, `ui/textarea/Textarea.vue:23`: у них тот же ring, но нет класса `.btn-press`, поэтому тень глубины его не перекрывает.
- Не менять тесты или проверочные материалы ради прохождения проверок; без новых зависимостей.
- При смысловом drift приведённых фрагментов остановиться и сообщить. Перенумерация строк после других выбранных планов не является drift.

## Verification

- **Mechanical**: `pnpm build`, exit 0; при общей реализации выполнить один раз после всех выбранных планов.
- **Runtime**: работающий сервер либо `pnpm dev`, http://localhost:3333. На `/auth` нажимать Tab/Shift+Tab, не отправляя форму. Подтвердить видимость focus на основной и secondary passkey-кнопке, если последняя доступна.
- Открыть обычные формы приложения и проверить существующие ghost/outline/destructive-кнопки. На `/welcome` Tab проверить UiButton as-child ссылки. Если нужного варианта нет на доступной странице, явно отметить непокрытый вариант, не подменять проверку добавленной демо-кнопкой.
- В консоли после настоящего Tab: `const b = document.activeElement; console.log(b.matches(':focus-visible'), getComputedStyle(b).outlineStyle, getComputedStyle(b).outlineWidth, getComputedStyle(b).outlineOffset)`. Для UiButton ожидаются true, solid, 2px, 2px.
- **Feel check**: фокус появляется сразу; Tab не вызывает движение кнопки. При удержании Space outline не исчезает вслед за выступом. Для destructive не отпускать Space на действии удаления; использовать безопасную кнопку или отменить действие уходом фокуса.
- Проверить light/dark и default/sharp: фокус виден с глубиной и без неё, не обрезан footer или соседним контейнером.
- Включить forced-colors через DevTools и повторить Tab: outline остаётся видимым. Включить reduced-motion и повторить: focus остаётся мгновенным. При замедлении transitions до 10% focus не интерполируется.
- **Done when**: клавиатурный focus виден на доступных вариантах и ссылках независимо от выступа, пресета и нажатия; бизнес-поведение не изменено.
