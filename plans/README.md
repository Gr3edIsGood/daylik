# Планы анимаций и глубины кнопок

Источник: аудит кнопок с эффектом глубины (`improve-animations` + `find-animation-opportunities`), commit `fe3cae3`. Аудит выполнен по исходникам: во время аудита localhost:3333/:3000 были недоступны, поэтому каждый план содержит обязательную runtime-проверку.

| # | План | Severity | Status | Файлы |
|---|---|---|---|---|
| 001 | [Красные кнопки удаления: destructive-вариант](001-destructive-button-depth.md) | MEDIUM | DONE | finance/AccountModal.vue, finance/CategoryModal.vue |
| 002 | [Независимый focus-outline UiButton](002-button-focus-outline.md) | HIGH | DONE | ui/button/index.ts |
| 003 | [Выступ сохраняется в disabled/loading](003-preserve-disabled-button-depth.md) | MEDIUM | DONE | assets/css/globals.css |
| 004 | [Мягкое нажатие микрофона и кружков акцента](004-subtle-microphone-press.md) | MEDIUM | DONE | assets/css/globals.css, layout/BottomNav.vue, layouts/default.vue |

## Порядок выполнения

1. **002** — первым: единственный HIGH (доступность клавиатуры), один файл, не пересекается с остальными.
2. **001** — две точечные замены props; использует существующее правило `.btn-press[data-variant="destructive"]` в globals.css.
3. **003** — правит resting-shadow правила в globals.css, в том числе destructive-правило, на которое опирается 001.
4. **004** — добавляет token `--ease-out` и класс `.press-subtle` в globals.css.

## Зависимости и конфликты

- Независимы по логике; все четыре можно реализовать в одной ветке.
- 003 и 004 оба правят `app/assets/css/globals.css`, но разные блоки (строки 237–252 и `:root` + новый блок после 265). Выполнять последовательно, номера строк после первого сдвигаются — это не drift.
- 001 опирается на destructive resting-shadow; после 003 его селектор меняется с `:not(:disabled)` на без него — на 001 это не влияет.
- **PWA cache revision** (`public/sw.js:5`, `daylik-v3`): при общей поставке поднять **один раз** после всех планов (`daylik-v4`), не по разу на план.
- **Сборка**: при общей поставке — один `pnpm build` после всех планов.

## Отклонено (не делать)

- Движение в нижней навигации (`BottomNav.vue:59`): 100+ раз в день.
- Дополнительная анимация цифровой клавиатуры (`finance/QuickAmountSheet.vue:281`): быстрый повторный ввод; `active:scale-95` уже в допустимом диапазоне.
- Глубина для ghost/link (`ui/button/index.ts:18–19`): плоский вид намеренный.
- Плоские пресеты sharp/mono (`--btn-press-depth: 0px`): намеренное решение, не ошибка.
- `app/assets/css/main.css` (`.voice-mic`) и `VoiceBubble.vue`: не подключены к текущему интерфейсу.

## Дополнительные возможности (не оформлены в планы)

- Смена footer на подтверждение удаления (`AccountModal.vue:130`, `CategoryModal.vue:172`): fade-in `opacity 0 → 1`, `150ms cubic-bezier(0.23, 1, 0.32, 1)`.
- Кнопка копирования ссылки (`modals/ShareProjectModal.vue:112`): press `scale(0.97)`, `160ms cubic-bezier(0.23, 1, 0.32, 1)` — после 004 можно просто добавить класс `.press-subtle`.
