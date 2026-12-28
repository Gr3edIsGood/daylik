# TinyASR в Daylik: лицензионный анализ

> **Не юридическая консультация.** Это сводка первичных источников (текст лицензий, FAQ FSF, файлы апстрима, ГК РФ) с инженерной оценкой. Места, помеченные «серая зона» или «оценка», — интерпретации, а не установленные факты; список вопросов для юриста — в конце.
>
> Дата исследования: 2026-12-28. Апстрим: `dkaraush/tinyasr` @ [`39021c5`][t-tree]. Пометка **[вывод]** — умозаключение, которое не следует прямо из источника.

## Принятое решение (2026-12-28): вариант B

- Распознаватель — отдельная программа `app/lib/recognizer/` (worker, обвязка WASM, ресемплер, загрузка файлов, манифест) под GPL-3.0-or-later, со SPDX-заголовками и README. SPA (`app/lib/speechRecognizer.ts`) только запускает воркер и обменивается сообщениями `protocol.ts`; из каталога программы импортируются лишь типы (стираются при сборке) и данные `manifest.json` для страницы лицензий.
- При каждой сборке: `scripts/fetch-asr.mjs` кладёт в `/asr/<версия>/` файлы TinyASR, `LICENSE.txt`, `LICENSE-silero-vad.txt`, `LICENSE-rust-std-MIT.txt`, `NOTICE.txt` и зеркало исходников `tinyasr-<версия>-src.tar.gz` (файлы сверяются с git-хешами коммита); `scripts/pack-recognizer.mjs` публикует исходник распознавателя в `/oss/daylik-recognizer-src.tar.gz`.
- Страница `/licenses` открыта всем; ссылки — футер лендинга, настройки приложения, уведомление в панели загрузки модели (§0/§5(d)).
- Не сделано: 265-МБ float32-чекпойнт не зеркалится (ссылка на закреплённую ревизию HF); оферта вне репозитория не проверена; открытые npm-зависимости клиента не инвентаризированы; письмо автору (вариант C) — на усмотрение владельца.

## Краткий вывод

1. **Раздавая WASM и веса браузерам, Daylik занимается conveying по GPLv3.** Публикация на публичном веб-сервере — это «making available to the public», а значит conveying ([§0][gpl-s0], [FAQ #v3MakingAvailable][faq-v3MakingAvailable]). FAQ прямо относит этот случай к JavaScript и другим программам, которые сайт отдаёт посетителю ([#UnreleasedMods][faq-UnreleasedMods], второй абзац). Неизменённые бинарники не освобождают от обязанностей ([#UnchangedJustBinary][faq-UnchangedJustBinary]).
2. **Для самих файлов TinyASR обязанности выполнимы и почти выполнены.** Нужны: текст GPL рядом с файлами (уже есть), ясные указания на Corresponding Source рядом с объектным кодом (есть, но лучше уточнить) и гарантия, что исходники останутся доступны ([§6(d)][gpl-s6]). Ссылаться на GitHub апстрима разрешено, но ответственность за доступность остаётся на Daylik, поэтому стоит держать **собственное зеркало** исходников для `39021c5` (около 1 МБ кода).
3. **Главный риск — клиентская обвязка.** `worker.ts` и `engine.ts` вызывают экспортированные функции WASM и пишут данные в его линейную память. По позиции FSF это объединённая программа («function calls within a shared address space», «shared memory … pretty much equivalent to dynamic linking»: [#MereAggregation][faq-MereAggregation], [#GPLPlugins][faq-GPLPlugins]). Консервативный вывод: при распространении обвязка должна быть под GPL-совместимой лицензией с открытым исходным кодом. Позиция FSF — не закон, но спорить с ней придётся в суде.
4. **Остальной SPA — серая зона, но защитимая.** Он общается с воркером через `postMessage`, передавая простые данные (PCM в одну сторону, текст в другую). Это ближе к «arm's length», чем к линковке ([#GPLInProprietarySystem][faq-GPLInProprietarySystem]). Защиту даёт только аккуратное разделение по существу **и** по форме: отдельная программа, отдельная лицензия, отдельный опубликованный исходник.
5. **Сервер Daylik и транскрипты под GPL не попадают.** Сервер никому не передаётся, а TinyASR в нём нет; лицензия — GPL, не AGPL ([#UnreleasedMods][faq-UnreleasedMods]). Транскрипты — результат работы программы, и GPL на них не распространяется ([§2][gpl-s2], [#WhatCaseIsOutputGPL][faq-WhatCaseIsOutputGPL], [#GPLOutput][faq-GPLOutput]).
6. **Веса модели апстрим явно лицензирует под GPL-3.0-or-later.** Охраняются ли веса авторским правом вообще и что считается их «исходным кодом», не решено: FSF признаёт, что обучающие данные не являются исходником «в обычном смысле» ([FSF, 2024][fsf-ml]). Практичный подход: считать веса covered work, а их Corresponding Source — float32-чекпойнт и скрипты из `train/` на Hugging Face.
7. **Сторонние уведомления выполнены не полностью.** Для Silero VAD (MIT) нужен полный текст MIT и строка `Copyright (c) 2020-present Silero Team` рядом с `.onnx`; в `NOTICE.txt` сейчас только название. Для YODAS v3 разумно указать датасет, ESPnet, CC BY 3.0 и статью, как просит карточка датасета.
8. **Рекомендация (оценка, решение за владельцем).** Лучший баланс даёт вариант **B**: вынести распознаватель (воркер, обвязку, сборку) в отдельную публичную GPL-программу, зеркалировать исходники TinyASR и завести страницу «Лицензии и открытое ПО». Остаточный риск — **низкий–средний**. Минимальный риск — вариант **C** (отдельная лицензия от правообладателей) или **A** (весь клиент под GPL). Вариант **D** снимает GPL-обязанности, но ломает обещание «аудио не покидает устройство».

---

## Как Daylik использует TinyASR (база для анализа)

- Сервер Daylik отдаёт из `/asr/39021c5/` файлы `tinyasr.wasm` / `tinyasr-relaxed.wasm`, `en-ru-uk.tzf.gz.bin`, `silero_vad.onnx.gz.bin`, `LICENSE.txt` и `NOTICE.txt`. Их SHA-256 закреплены в `app/lib/asr/manifest.json`.
- Все файлы — **неизменённые копии апстрима**.
  - SHA-256 модели `5215d4e6…2f53` совпадает с файлом `models/en-ru-uk.tzf.gz` в репозитории [Hugging Face `TelegramMessenger/TinyASR`][hf-tree-models].
  - Распакованный `silero_vad.onnx` (sha256 `f6f4407b…9b31`, 2 204 103 байт) побайтно совпадает с [`src/silero_vad/data/silero_vad.onnx`][silero-data] в репозитории Silero (последнее изменение — коммит `57053ec`, «v6.3 models»; проверено сравнением хешей).
- WASM собран апстримом скриптом [`web/build.sh`][t-build] из крейта [`web/wasm`][t-wasm-cargo]. Бинарники в `web/` перестроены в том же коммите `39021c5`, что и последнее изменение `src/` (по истории коммитов GitHub).
- Внутри WASM есть строки путей `/rustc/995a6320…/library/{std,core,alloc}/…`. Значит, в бинарник статически вкомпилирована стандартная библиотека Rust (лицензия [MIT OR Apache-2.0][rust-copyright]; проверено через `strings`).
- Закрытый TypeScript Daylik (`app/lib/asr/engine.ts`, `worker.ts`, `resampler.ts`) создаёт экземпляр WASM в Web Worker и вызывает `tinyasr_alloc`, `tinyasr_load`, `tinyasr_file_new`, `tinyasr_file_set_context`, `tinyasr_file_push`, `tinyasr_file_next` и другие функции. Он пишет PCM, байты модели и строки-подсказки (имена) в линейную память и читает оттуда JSON. Остальной SPA общается с воркером через `postMessage`.

---

## 1. Является ли раздача WASM и весов «conveying»? Что именно нужно сделать

### 1.1. Да, это conveying

- [GPLv3 §0][gpl-s0]:
  - *"To 'propagate' a work means … Propagation includes copying, distribution (with or without modification), **making available to the public** …"*;
  - *"To 'convey' a work means any kind of propagation that enables other parties to make or receive copies. Mere interaction with a user through a computer network, with no transfer of a copy, is not conveying."*
- Браузер пользователя получает копию файлов, так что это не «mere interaction».
- [FAQ #v3MakingAvailable][faq-v3MakingAvailable]: *"One example of 'making available to the public' is putting the software on a public web or FTP server … you need to fulfill the GPL's obligations right away as well."*
- [FAQ #UnreleasedMods][faq-UnreleasedMods], второй абзац: *"Compare this to a situation where the web site contains or links to separate GPLed programs that are distributed to the user when they visit the web site (often written in JavaScript, but other languages are used as well). In this situation the source code for the programs being distributed must be released to the user under the terms of the GPL."*
- Неизменённость файлов не освобождает от обязанностей. [FAQ #UnchangedJustBinary][faq-UnchangedJustBinary]: *"if you distribute binaries, you must distribute the complete corresponding source code too."*
- По ГК РФ это тоже «использование»: [ст. 1270 п. 2 пп. 11][gk-1270] — «доведение произведения до всеобщего сведения» (см. раздел 9).

### 1.2. Что требуют §4 и §6 для неизменённого объектного кода

[§6][gpl-s6] разрешает передавать объектный код *"under the terms of sections 4 and 5, provided that you also convey the machine-readable Corresponding Source … in one of these ways"*. Для веб-раздачи подходит пункт (d).

**По §4** ([§4][gpl-s4]):

| Требование | Статус в Daylik |
|---|---|
| *"conspicuously and appropriately publish … an appropriate copyright notice"* | В апстриме нет ни одной copyright-строки (см. раздел 8). Достаточно указать проект, авторов и репозиторий **[вывод]**. |
| *"keep intact all notices stating that this License … apply"* | Неизменённые файлы своих уведомлений не содержат; README апстрима — источник фразы о GPL. |
| *"keep intact all notices of the absence of any warranty"* | Отказ от гарантий находится в §15–16 текста лицензии, который мы прикладываем. |
| *"give all recipients a copy of this License along with the Program"* | `LICENSE.txt` лежит рядом с файлами — выполнено. |

**По §6(d)** ([§6][gpl-s6]):

> *"Convey the object code by offering access from a designated place (gratis or for a charge), and offer equivalent access to the Corresponding Source in the same way through the same place at no further charge. … If the place to copy the object code is a network server, the Corresponding Source may be on a different server (operated by you or a third party) that supports equivalent copying facilities, provided you maintain clear directions next to the object code saying where to find the Corresponding Source. Regardless of what server hosts the Corresponding Source, you remain obligated to ensure that it is available for as long as needed to satisfy these requirements."*

FAQ подтверждает этот порядок:

- [#SourceAndBinaryOnDifferentSites][faq-SourceAndBinaryOnDifferentSites]: *"Yes. Section 6(d) allows this. However, you must provide clear instructions … and you must take care to make sure that the source remains available for as long as you distribute the object code."*
- [#AnonFTPAndSendSources][faq-AnonFTPAndSendSources]: *"No matter what you do, the source should be just as easy to access as the object code."*
- [#SourceInCVS][faq-SourceInCVS]: ссылка на систему контроля версий допустима, если выполнены два условия:
  - получение исходников не обременительно и доступно публичным свободным клиентом;
  - даны *"clear and convenient instructions for how to get the source for the exact object code they downloaded"*.

**Вывод по 1.2.** Ссылка на GitHub апстрима с точным коммитом формально допустима по §6(d) **[вывод]**: GitHub — сервер третьего лица, указания должны лежать «next to the object code». Однако обязанность обеспечить доступность остаётся на Daylik. Если апстрим удалит репозиторий или перепишет историю, Daylik окажется в нарушении. Поэтому рекомендуется:

- собственное зеркало исходников, например `/asr/39021c5/tinyasr-39021c5-src.tar.gz` или публичный git-форк;
- явный путь к исходникам в `NOTICE.txt` и на странице лицензий.

Архив кода маленький: `src/`, `include/`, `web/wasm/`, `web/build.sh`, `Cargo.toml`, `LICENSE`, `README.md` — около 1 МБ ([дерево коммита][t-tree]).

### 1.3. Что входит в Corresponding Source

Определение из [§1][gpl-s1]:

> *"all the source code needed to generate, install, and (for an executable work) run the object code and to modify the work, including scripts to control those activities. However, it does not include the work's System Libraries, or general-purpose tools or generally available free programs which are used unmodified …"*

Там же: *"the source code for shared libraries and dynamically linked subprograms that the work is specifically designed to require, such as by intimate data communication or control flow"*.

**Для `tinyasr.wasm` / `tinyasr-relaxed.wasm`** (по [дереву коммита][t-tree]):

- `src/**`, `include/tinyasr.h`, `include/tinylid.h`, `Cargo.toml`, `LICENSE`;
- `web/wasm/Cargo.toml` и `web/wasm/src/lib.rs` — `cdylib`, который экспортирует C API и `tinyasr_alloc`/`tinyasr_dealloc` ([lib.rs][t-wasm-lib]);
- `web/build.sh` — это и есть *"scripts to control those activities"*. Однопоточные варианты он собирает командой `RUSTFLAGS="-C target-feature=+simd128[,+relaxed-simd]" cargo build --release --target wasm32-unknown-unknown` ([build.sh][t-build]).

Чего туда не входит:

- `Cargo.lock` в `.gitignore`, но у крейта нет зависимостей (`[dependencies]` пуст), поэтому ничего не теряется.
- Компилятор Rust — «general-purpose tool», в Corresponding Source не входит.
- Стандартная библиотека Rust, вкомпилированная в WASM, — отдельный вопрос уведомлений (MIT/Apache-2.0, см. раздел 11), а не GPL.
- Побитовая воспроизводимость не требуется: [FAQ #MustSourceBuildToMatchExactHashOfBinary][faq-MustSourceBuildToMatchExactHashOfBinary].

**Для весов `en-ru-uk.tzf.gz`** — серая зона, подробнее в разделе 3.

- В GPL «source code» — это *"the preferred form of the work for making modifications to it"* ([§1][gpl-s1]).
- Апстрим сам указывает такую форму. По [карточке HF][hf-card] в `checkpoints/float32/` лежат *"30 original training/master checkpoints as `model.safetensors`, plus 10 dequantized runtime checkpoints"*.
- Для `en-ru-uk` чекпойнт — **original** ([checkpoints/README][hf-ckpt-readme]): `checkpoints/float32/en-ru-uk/model.safetensors` (≈265 МБ), `config.json`, `tokens.json`, `tokenizer/` ([листинг][hf-tree-ckpt]).
- Скрипты квантования и экспорта лежат в [`train/`][hf-train-readme]: `qat_and_export.sh`, `export_tzf_zapformer.py` и др.
- Обучающие данные (YODAS) Daylik распространять **не** обязан **[вывод]**. Ни лицензия, ни апстрим не называют их частью «source». FSF прямо пишет: *"training data is not the 'source code' of model parameters in the usual sense"* ([FSF][fsf-ml]).

Практичный вариант: в указаниях на исходники дать ссылку на HF с **фиксированной ревизией**. На дату исследования `main` = `7a22af6ecb5b28aab96afb92be6b528b079a4d7d` ([API модели][hf-api]). Зеркалить 265 МБ чекпойнта — по решению юриста. Обязанность «ensure that it is available» из §6(d) формально распространяется и на этот источник, если веса — covered work.

---

## 2. Объединённая работа: что должно быть под GPL

### 2.1. Что говорит FSF

- [#MereAggregation][faq-MereAggregation]:
  - *"Where's the line between two separate programs, and one program with two parts? This is a legal question, which ultimately judges will decide. We believe that a proper criterion depends both on the mechanism of communication (exec, pipes, rpc, **function calls within a shared address space**, etc.) and the semantics of the communication (what kinds of information are interchanged)."*
  - *"If modules are designed to run linked together in a shared address space, that almost surely means combining them into one program. By contrast, pipes, sockets and command-line arguments are communication mechanisms normally used between two separate programs. … But if the semantics of the communication are intimate enough, exchanging complex internal data structures, that too could be a basis to consider the two parts as combined into a larger program."*
- [#GPLPlugins][faq-GPLPlugins]:
  - *"If the main program dynamically links plug-ins, and they make function calls to each other and share data structures, we believe they form a single combined program …"*;
  - *"Using shared memory to communicate with complex data structures is pretty much equivalent to dynamic linking."*
- [#NFUseGPLPlugins][faq-NFUseGPLPlugins]: *"If they form a single combined program then the main program must be released under the GPL or a GPL-compatible free software license … However, if they are separate works then the license of the plug-in makes no requirements about the main program."*
- [#IfLibraryIsGPL][faq-IfLibraryIsGPL]: *"Yes, because the program actually links to the library. As such, the terms of the GPL apply to the entire combination. The software modules that link with the library may be under various GPL compatible licenses, but the work as a whole must be licensed under the GPL."*
- [#LinkingWithGPL][faq-LinkingWithGPL]: *"Not exactly. It means you must release your program under a license compatible with the GPL … The combination itself is then available under those GPL versions."* Следствие: собственный код можно выпустить под MIT или Apache-2.0, но объединение в целом распространяется на условиях GPL.
- [#IfInterpreterIsGPL][faq-IfInterpreterIsGPL] — близкая аналогия для JS ↔ WASM: *"when the interpreter is extended to provide 'bindings' to other facilities … the interpreted program is effectively linked to the facilities it uses through these bindings."*
- [#GPLInProprietarySystem][faq-GPLInProprietarySystem]:
  - *"in many cases you can distribute the GPL-covered software alongside your proprietary system. To do this validly, you must make sure that the free and nonfree programs communicate **at arms length**, that they are not combined in a way that would make them effectively a single program."*
  - Там же о форме: *"If people were to distribute GPL-covered software calling it 'part of' a system that users know is partly proprietary, users might be uncertain of their rights … But if they know that what they have received is a free program plus another program, side by side, their rights will be clear."*
- [#GPLWrapper][faq-GPLWrapper]: *"The fact that proprietary module A communicates with GPL-covered module C only through X11-licensed module B is legally irrelevant; what matters is the fact that module C is included in the whole."* Значит, промежуточный слой под пермиссивной лицензией **не спасает**, если всё вместе — одна программа.
- [§5][gpl-s5], определение «aggregate»: *"separate and independent works, which are not by their nature extensions of the covered work, and which are not combined with it such as to form a larger program"*. Включение в aggregate *"does not cause this License to apply to the other parts"*.
- [§5(c)][gpl-s5]: *"You must license the entire work, as a whole, under this License … regardless of how they are packaged."*

### 2.2. Оценка по частям

**(a) Обвязка воркера (`engine.ts`, `worker.ts`, по факту и `resampler.ts`, если он в том же воркере).**

- Механизм: прямые вызовы экспортированных функций и запись и чтение в общей линейной памяти WASM, то есть одно адресное пространство.
- Семантика: указатели, буферы PCM, байты модели, C-строки, JSON. Это ровно *"function calls within a shared address space"* и *"shared memory … pretty much equivalent to dynamic linking"*.
- **Оценка: по позиции FSF это одна объединённая программа с TinyASR.** Обвязку нужно распространять под GPL-3.0-or-later или GPL-совместимой лицензией вместе с исходниками. Отказ — **высокий риск** претензии.
- Аргумент «это просто API, а не производное произведение» юридически возможен, но не проверен ни в одной известной практике (см. «Что требует юриста»).

**(b) Весь клиентский бандл (Nuxt SPA).**

- Механизм: `postMessage` между главным потоком и Web Worker, то есть отдельные потоки и отдельная память; данные — `Float32Array` PCM в одну сторону, текст транскрипта и подсказки-строки в другую.
- По критериям [#MereAggregation][faq-MereAggregation] это ближе к «pipes/sockets», а не к линковке: обмениваются простыми данными, а не «complex internal data structures».
- Против этого говорит упаковка: воркер собирается Vite как чанк **того же** приложения, отдаётся с того же origin, а в UI подаётся как функция Daylik, а не как «отдельная свободная программа рядом».
- FAQ сам говорит, что граница — *"partly a matter of substance and partly form"* ([#GPLInProprietarySystem][faq-GPLInProprietarySystem]).
- **Оценка: серая зона.** При чётком разделении по форме (отдельный пакет или репозиторий под GPL, отдельная страница лицензий, отдельные уведомления, «arm's length»-протокол на простых сообщениях) позиция защитима, риск **низкий–средний**. Если оставить как есть (закрытая обвязка в том же бандле, «часть Daylik»), риск **средний–высокий**, потому что спор начнётся с пункта (a).

**(c) Сервер (Nitro, Groq и т. д.).**

- Сервер не передаётся пользователям, а TinyASR на нём вообще не работает.
- [§0][gpl-s0]: *"Mere interaction with a user through a computer network, with no transfer of a copy, is not conveying."*
- [FAQ #UnreleasedMods][faq-UnreleasedMods], первый абзац: *"The GPL permits anyone to make a modified version and use it without ever distributing it to others … The situation is different when the modified program is licensed under the terms of the GNU Affero GPL."* TinyASR лицензирован под GPL, не под AGPL ([Cargo.toml][t-cargo]: `license = "GPL-3.0-or-later"`).
- **Оценка: обязанностей нет, риск минимальный.**

### 2.3. Просьба автора в README — не условие лицензии

- [README апстрима][t-readme-license]: *"If you distribute the app with this library or models, either for non-commercial or commercial use, **please** contribute to open source and release source code of your app."*
- Это просьба, а не дополнительное условие. Файл `LICENSE` содержит неизменённый текст GPLv3. Более того, GPL запрещает добавлять «further restrictions» ([§7][gpl-s7], [§10][gpl-s10]).
- Юридически просьба ничего не добавляет **[вывод]**. Но она показывает ожидания правообладателя и, вероятно, его толкование «app» как объединённой работы. Для оценки риска претензии это важно.

---

## 3. Являются ли веса модели «программой» и covered work

- GPL не ограничивается программным кодом. [§0][gpl-s0]: *"'The Program' refers to any copyrightable work licensed under this License."* [FAQ #GPLOtherThanSoftware][faq-GPLOtherThanSoftware]: *"You can apply the GPL to any kind of work, as long as it is clear what constitutes the 'source code' for the work."*
- Апстрим явно включает модели в предмет лицензии:
  - GitHub: *"tinyasr, including the model files in `models/`, is licensed under the GNU General Public License v3.0 or later"* ([README][t-readme-license]);
  - HF: *"including the quantized models in `models/` and float32 checkpoints in `checkpoints/`"* ([карточка HF][hf-card], метаданные `license: gpl-3.0`).
- **Открытые вопросы:**
  - Охраняются ли веса авторским правом вообще. Это численные параметры, полученные обучением, а не творческим трудом человека в обычном смысле. Если охраны нет, условия GPL на них, строго говоря, не «держатся». В РФ возможна и договорная квалификация через [ст. 1286.1][gk-1286-1]. Это вопрос для юриста; ответа в первичных источниках нет.
  - Что считать «preferred form for modification». FSF в [заявлении 2024 г.][fsf-ml] пишет: *"Model parameters are made by running training software over training data, but they are not necessarily the result of translating anything written by a human author. So, training data is not the 'source code' of model parameters in the usual sense."* Окончательный текст критериев «free ML application» FSF, по результатам поиска на дату исследования, **не опубликован** **[вывод — по поиску, не по исчерпывающей проверке]**. Официальной позиции FSF о применении GPL к весам в GPL FAQ нет.
- **Практика:** относиться к `en-ru-uk.tzf.gz` как к covered work в объектной форме. Исходником считать float32-чекпойнт, токенизатор и скрипты `train/` на HF (раздел 1.3). Это совпадает с тем, что апстрим публикует сам.
- Объединения модели с кодом Daylik нет. Модель — данные, которые загружаются в программу TinyASR. По аналогии с [#IfInterpreterIsGPL][faq-IfInterpreterIsGPL] (*"The interpreted program, to the interpreter, is just data"*) **[вывод]**, лицензия весов на код Daylik не влияет. Код Daylik затрагивает только вопрос из раздела 2.

---

## 4. Транскрипты пользователей

- [§2][gpl-s2]: *"The output from running a covered work is covered by this License only if the output, given its content, constitutes a covered work."*
- [FAQ #WhatCaseIsOutputGPL][faq-WhatCaseIsOutputGPL]: *"The output of a program is not, in general, covered by the copyright on the code of the program."*
- [FAQ #GPLOutput][faq-GPLOutput]: *"If the user uses your program to enter or convert her own data, the copyright on the output belongs to her, not you. More generally, when a program translates its input into some other form, the copyright status of the output inherits that of the input it was generated from."*
- **Вывод:** транскрипт — это преобразованная речь пользователя. GPL на него не распространяется: ни на устройстве, ни после отправки на сервер Daylik или в Groq. Риск отсутствует.

---

## 5. «Appropriate Legal Notices» в интерактивном интерфейсе

- Определение, [§0][gpl-s0]: интерфейс показывает ALN, если в нём есть *"a convenient and prominently visible feature that (1) displays an appropriate copyright notice, and (2) tells the user that there is no warranty for the work …, that licensees may convey the work under this License, and how to view a copy of this License. If the interface presents a list of user commands or options, such as a menu, a prominent item in the list meets this criterion."*
- Когда требуется, [§5(d)][gpl-s5]: *"If the work has interactive user interfaces, each must display Appropriate Legal Notices; however, if the Program has interactive interfaces that do not display Appropriate Legal Notices, your work need not make them do so."* §5 относится к «work based on the Program»; для объектного кода §6 отсылает к §4 и §5.
- Применение к Daylik **[вывод]**:
  - Неизменённый WASM сам по себе интерфейса не имеет: это библиотека.
  - Если клиент Daylik (или отдельная программа-распознаватель из варианта B) — «work based on the Program» и у него есть UI, §5(d) требует ALN. Исключение «if the Program has interactive interfaces that do not display ALN» буквально не срабатывает: у TinyASR интерактивных интерфейсов нет вовсе.
  - Безопаснее всего показать ALN в голосовом UI в любом варианте, кроме D.
- Что показать в голосовом интерфейсе (пункт меню или ссылка рядом с «Скачать модель», сейчас `voice.model.license`):
  1. Copyright-уведомление TinyASR (см. раздел 8) и, если клиент или обвязка под GPL, — Daylik.
  2. Фразу об отсутствии гарантий.
  3. Фразу о праве распространять работу на условиях GNU GPL v3 или более поздней.
  4. Ссылку на текст лицензии и на исходники.
- Для неграфических интерфейсов достаточно, чтобы уведомления были *"readily available to the user in your interface"* ([FAQ #NonvisualLegalNotices][faq-NonvisualLegalNotices]).

---

## 6. Silero VAD (MIT)

- Файл [LICENSE][silero-license] в `snakers4/silero-vad` (ветка master; файл не менялся с 2020-11-23, коммит `caddb3b`):
  - **Точная строка:** `Copyright (c) 2020-present Silero Team`;
  - **Условие:** *"The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software."*
- README Silero: *"Published under permissive license (MIT) Silero VAD has zero strings attached"* ([README][silero-readme]). В разделе «Citations» там приведён BibTeX с `author = {Silero Team}`; это просьба цитировать в публикациях, а не условие лицензии.
- Daylik раздаёт побайтную копию `silero_vad.onnx` (раздел «Как Daylik использует…»), то есть «copy of the Software». **Рядом с файлом нужно положить полный текст MIT с этой строкой**, например `/asr/39021c5/LICENSE-silero-vad.txt`, и продублировать его на странице лицензий.
- Сейчас `NOTICE.txt` содержит только «Silero VAD (MIT)» и ссылку. Строгое условие MIT это **не выполняет**.
- Апстрим TinyASR кладёт `silero_vad.onnx.gz` в `models/`, а README говорит, что «model files in `models/`» лицензированы под GPL. Перелицензировать чужую работу апстрим не может. Для этого файла действует MIT от Silero Team **[вывод]**; MIT совместима с GPL, конфликта нет.

---

## 7. YODAS v3 и CC BY 3.0

- Что пишет апстрим ([README][t-readme-license]): *"Models were trained primarily on YODAS v3 (ESPnet, CC BY 3.0), a corpus of Creative Commons-licensed YouTube audio; see the dataset card for per-source attribution."*
- Карточка датасета [espnet/yodas3][yodas3-card]:
  - Описание: *"over 1.1 million hours of audio that were originally released under a **CC-BY-3.0** license"*. При этом поле метаданных карточки — `license: cc-by-4.0`; это расхождение внутри первоисточника.
  - Цитирование: *"We ask that you cite our paper if you use any of the resources we release under YODAS v3. If you re-release a large amount of data from YODAS v3 … put the below bibtex in any requested citations section."* Статья: Chen W., Takamichi S., Shiota S., Fukayama S., Cornell S., Watanabe S. *YODAS v3: Over 1 Million Hours of High-Bandwidth, Stereophonic, Multilingual Speech.* Interspeech 2026, pp. 5367–5372, doi:10.21437/Interspeech.2026-386.
  - Пообъектной атрибуции (по каналам или авторам) в карточке **нет**. Метаданные ключуются *"encrypted id"*, так что практически собрать атрибуцию по каждому видео нельзя.
- [CC BY 3.0 Unported, §4(b)][ccby3-legal]: атрибуция обязательна, *"If You Distribute, or Publicly Perform the Work or any Adaptations or Collections"*. «Adaptation» — *"a work based upon the Work … in any form recognizably derived from the original"* ([§1(a)][ccby3-legal]).
- **Оценка (серая зона):**
  - Daylik не распространяет сами аудиозаписи.
  - Является ли обученная модель «Adaptation» конкретных записей, не решено. Модель не содержит записи «recognizably» **[вывод]**, поэтому строгой обязанности атрибуции, скорее всего, нет.
  - Обычный уровень добросовестности — атрибуция в том виде, который рекомендует апстрим. Она дешёвая.
- Рекомендуемый текст для страницы лицензий:

  > Модели распознавания TinyASR обучены преимущественно на датасете YODAS v3 (ESPnet), собранном из аудио YouTube под лицензией Creative Commons Attribution 3.0 (https://creativecommons.org/licenses/by/3.0/). Карточка датасета: https://huggingface.co/datasets/espnet/yodas3. Chen W. et al., «YODAS v3: Over 1 Million Hours of High-Bandwidth, Stereophonic, Multilingual Speech», Interspeech 2026, doi:10.21437/Interspeech.2026-386.

- CC BY запрещает подразумевать одобрение: *"You may not implicitly or explicitly assert or imply any connection with, sponsorship or endorsement by the Original Author…"* ([§4(b)][ccby3-legal]). Формулировка выше этому правилу следует.

---

## 8. Правообладатели TinyASR

Что найдено в репозитории на `39021c5`:

| Где искали | Что найдено |
|---|---|
| [`LICENSE`][t-license] | Стандартный текст GPLv3. Шаблон «How to Apply» (`Copyright (C) <year> <name of author>`) **не заполнен**: copyright-строки проекта нет. |
| [`Cargo.toml`][t-cargo] | `license = "GPL-3.0-or-later"`, `repository = "https://github.com/dkaraush/tinyasr"`. Поля `authors` **нет**. |
| Исходники `src/**`, `include/*.h`, `web/build.sh`, `web/wasm/**`, `web/index.html` | Поиск по `copyright`, `(c)`, `©`, `author`, `SPDX`: **ни одного заголовка с правообладателем**. |
| [README][t-readme-license] | Строки «Copyright …» нет. Раздел Attribution: *"The Uzbek model was trained in collaboration with kotib.ai"* (к модели en-ru-uk не относится). |
| История git до `39021c5` ([commits API][t-commits], [contributors][t-contributors]) | 91 коммит. `dkaraush` — 87 (имя автора в коммитах «dkaraush» или «Dmytro Karaush»). Остальные: `bigbruno` (Bruno Gonçalves) — 2, `morethanwords` (Eduard Kuzmenko, «Rebuild TinyASR WASM and add multithreaded TinyLID») — 1, `miletskiy` (Sergiy Miletskyi) — 1. |
| Профиль GitHub [`dkaraush`][gh-dkaraush] | name: «Dmytro Karaush», location: Ukraine, company не указана. |
| [Hugging Face `TelegramMessenger/TinyASR`][hf-api] | Публикатор — организация **TelegramMessenger** (`author: "TelegramMessenger"`). Все коммиты HF загружены пользователем `dkaraush`. Карточка ссылается на Telegram-Android как на эталон интеграции. |

**Вывод.** Явного правообладателя апстрим **не указывает**. Фактический основной автор — Dmytro Karaush (`dkaraush`); есть ещё три контрибьютора с небольшими правками. Модели опубликованы организацией TelegramMessenger. Может ли исключительное право принадлежать работодателю или Telegram, из источников **неизвестно** — вопрос к юристу и важен для варианта C.

Рекомендуемое уведомление, без выдуманных фактов:

> TinyASR — © Dmytro Karaush (github.com/dkaraush) и другие авторы TinyASR. Опубликовано на https://github.com/dkaraush/tinyasr и https://huggingface.co/TelegramMessenger/TinyASR под GNU GPL v3.0 или более поздней версии.

---

## 9. Российское право

- Программы для ЭВМ охраняются *«так же, как авторские права на произведения литературы»* ([ст. 1261 ГК РФ][gk-1261]). Значит, к ним применима [ст. 1286.1][gk-1286-1] «Открытая лицензия на использование произведения науки, литературы или искусства».
- Ключевые положения ст. 1286.1:
  - п. 1: открытая лицензия — *«договор присоединения. Все ее условия должны быть доступны неопределенному кругу лиц …»*; в ней *«может содержаться указание на действия, совершение которых будет считаться акцептом … В этом случае письменная форма договора считается соблюденной»*. GPL §9 так и устроена: *"by modifying or propagating a covered work, you indicate your acceptance of this License"* ([§9][gpl-s9]);
  - п. 3: *«Открытая лицензия является безвозмездной, если ею не предусмотрено иное»*; если срок не определён, то *«в отношении программ для ЭВМ … на весь срок действия исключительного права»*; территория по умолчанию — весь мир;
  - п. 4: лицензиар *«вправе в одностороннем порядке полностью или частично отказаться от договора»*, если лицензиат предоставляет третьим лицам права *«за пределами прав и (или) на иных условиях, чем те, которые предусмотрены открытой лицензией»*. По смыслу это аналог прекращения по GPL §8; в GPL есть ещё механизм восстановления, если нарушение устранено в течение 30 дней после уведомления ([§8][gpl-s8]);
  - п. 5: при нарушении — меры защиты по ст. 1252 и 1252.1.
- Использование, на которое нужна лицензия: раздача файлов из `/asr/` — это *«доведение произведения до всеобщего сведения»* ([ст. 1270 п. 2 пп. 11][gk-1270]). Ст. 1270 п. 2 прямо оговаривает: *«независимо от того, совершаются ли соответствующие действия в целях извлечения прибыли или без такой цели»*.
- Санкции: компенсация по [ст. 1301][gk-1301] — *«от десяти тысяч до десяти миллионов рублей»*, либо двукратная стоимость экземпляров или права использования (по редакции на consultant.ru на дату исследования). Это дополнение к другим мерам: запрет, удаление.
- Платный сервис: GPL не запрещает коммерческое использование. [§4][gpl-s4]: *"You may charge any price or no price for each copy that you convey"*. Подписка Daylik+ сама по себе ничего не нарушает. Важно лишь, чтобы условия сервиса не добавляли «further restrictions» к GPL-компонентам ([§10][gpl-s10]): например, запрет пользователю копировать или исследовать WASM и модель.
- **[вывод]** Сама по себе GPL как открытая лицензия по ст. 1286.1 выглядит исполнимой в РФ. Что требует юриста: судебная практика по GPL, применимое право при иностранном (по профилю — украинском) правообладателе, язык лицензии.

---

## 10. Варианты для Daylik

| Вариант | Суть | Плюсы | Минусы | Риск по GPL |
|---|---|---|---|---|
| **A** — открыть клиент (весь или только обвязку) под GPL-3.0-or-later | Публичный репозиторий с исходниками клиента или обвязки; при распространении — GPL на объединённую работу ([#LinkingWithGPL][faq-LinkingWithGPL]) | Юридически самый чистый путь, если открыт весь клиент. Выполняет и просьбу автора из README | Весь клиент становится открытым: конкуренты могут копировать UI и логику. Сервер остаётся закрытым (раздел 2.2(c)). «Только обвязка» без разделения по форме фактически сводится к B, но хуже: бандл не изолирован | Весь клиент — **минимальный**. Только обвязка без разделения — **средний** (вопрос (b)) |
| **B** — отдельная GPL-программа «распознаватель» | `worker.ts`, `engine.ts`, `resampler.ts` и сборка лежат в отдельном публичном репозитории под GPL-3.0-or-later. SPA общается с воркером только через `postMessage` простыми сообщениями (PCM → текст). В UI и на странице лицензий распознаватель описан как отдельная свободная программа | Закрытым остаётся всё, кроме 3 небольших файлов. Совпадает с рецептом FAQ «arm's length… a free program plus another program, side by side» ([#GPLInProprietarySystem][faq-GPLInProprietarySystem]). Обвязка тривиальна, бизнес-ценности почти нет | Нужно поддерживать публичный репозиторий и синхронизировать его с продом. Граница по бандлу остаётся интерпретацией FSF, а не нормой закона | **Низкий–средний** |
| **C** — отдельная лицензия от правообладателей | Коммерческая или нестандартная лицензия от автора (и, возможно, от остальных контрибьюторов или Telegram) | Снимает вопрос полностью | Неясно, кто правообладатель (раздел 8). Несколько контрибьюторов. FAQ: *"most authors will stand firm and say no"* ([#SwitchToLGPL][faq-SwitchToLGPL]). README апстрима просит открывать код. Срок и стоимость неизвестны | **Минимальный** (при получении) |
| **D** — распознавание на сервере | TinyASR (native Rust) работает на сервере Daylik, клиенту ничего не передаётся | Нет conveying, поэтому нет GPL-обязанностей ([§0][gpl-s0], [#UnreleasedMods][faq-UnreleasedMods]) | Аудио покидает устройство: меняется приватностная модель и обещание пользователю, растут вопросы персональных данных и согласия, нагрузка и стоимость сервера, задержка | **Минимальный** по GPL; растут риски в области ПДн и продукта |

**Рекомендация (оценка):**

- **B** — сейчас, с тремя дополнениями:
  1. собственное зеркало исходников TinyASR `39021c5` и указание на HF-ревизию чекпойнтов;
  2. полный MIT-текст Silero рядом с `.onnx`;
  3. страница «Лицензии и открытое ПО» с ALN в голосовом UI.
- Причина: обвязка, которую по позиции FSF почти наверняка придётся открыть в любом случае (пункт 2.2(a)), не несёт коммерческой ценности. Остальная часть SPA при чистом разделении по форме защитима.
- Параллельно стоит написать автору (вариант C). Это недорого, и с учётом его просьбы в README может закончиться либо разрешением, либо ясностью позиции.
- Если юрист сочтёт (b) недостаточно защищённым — переход на **A** (весь клиент). D имеет смысл только если приватностная модель «на устройстве» не важна для продукта.

---

## 11. Что опубликовать: точный список

### 11.1. Рядом с объектным кодом: `/asr/39021c5/`

Требования: §4 (копия лицензии), §6(d) (*"clear directions next to the object code"*), MIT (уведомление в копиях).

1. `LICENSE.txt` — полный текст GPLv3. **Есть.**
2. `NOTICE.txt` — **дополнить**:
   - «TinyASR, unmodified, commit 39021c5372df3d311c9968583c60331e03ab097b»;
   - уведомление о правообладателях (раздел 8);
   - «Licensed under GNU GPL v3.0 or later; NO WARRANTY, see LICENSE.txt sections 15–16»;
   - **точные** ссылки на исходники:
     - `https://github.com/dkaraush/tinyasr/tree/39021c5372df3d311c9968583c60331e03ab097b`;
     - зеркало Daylik `…/asr/39021c5/tinyasr-39021c5-src.tar.gz`;
     - инструкция сборки WASM: `web/build.sh`;
     - исходная форма модели: `https://huggingface.co/TelegramMessenger/TinyASR/tree/7a22af6ecb5b28aab96afb92be6b528b079a4d7d/checkpoints/float32/en-ru-uk` и `…/train`;
   - блок Silero VAD (строка copyright + «MIT, see LICENSE-silero-vad.txt»);
   - блок YODAS v3 (раздел 7);
   - если выбран B — ссылка на репозиторий распознавателя Daylik.
3. `LICENSE-silero-vad.txt` — **добавить** полный MIT-текст с `Copyright (c) 2020-present Silero Team`.
4. `tinyasr-39021c5-src.tar.gz` — **добавить** зеркало: `src/`, `include/`, `web/wasm/`, `web/build.sh`, `Cargo.toml`, `LICENSE`, `README.md`.
5. **[вывод]** уведомление о Rust std (`Copyright (c) The Rust Project Contributors`, MIT OR Apache-2.0, [COPYRIGHT][rust-copyright]). Std статически вкомпилирован в WASM, а MIT требует сохранять уведомление в «substantial portions». Приоритет низкий, но обходится дёшево.

### 11.2. Публичная страница «Лицензии и открытое ПО»

Например, `dayliker.com/licenses`. Ссылаться на неё должны: футер лендинга, настройки или раздел «О приложении» в SPA и ссылка `voice.model.license` в голосовом UI (сейчас она ведёт на `NOTICE.txt`).

Содержание:

1. **TinyASR:**
   - что это и какие файлы раздаются (имена и SHA-256 из `manifest.json`), пометка «без изменений»;
   - уведомление о правообладателях;
   - лицензия GPL-3.0-or-later со ссылкой на локальную копию текста;
   - «Программа поставляется БЕЗ КАКИХ-ЛИБО ГАРАНТИЙ»;
   - «Вы вправе копировать и распространять её на условиях GNU GPL v3 или более поздней версии»;
   - ссылки на исходники (зеркало, GitHub@commit, HF@revision);
   - обязательство: «исходный код доступен по этим ссылкам всё время, пока Daylik распространяет данные файлы». Это прямо следует из §6(d).
2. **Распознаватель Daylik** (если B или A): ссылка на публичный репозиторий, лицензия, коммит или версия, соответствующие продакшену.
3. **Silero VAD:** полный текст MIT с copyright-строкой.
4. **YODAS v3:** атрибуция из раздела 7.
5. **Rust standard library:** короткое уведомление (п. 11.1.5).
6. Остальные открытые зависимости SPA (npm) в этом исследовании **не проверялись**. Страница — естественное место для их списка; генерировать его стоит автоматически.

### 11.3. В приложении: ALN по §0 и §5(d)

В голосовом интерфейсе рядом с предложением скачать модель — заметная ссылка или пункт меню «Лицензии». Текст должен содержать четыре элемента из §0 (раздел 5), например:

> Распознавание речи работает на TinyASR (© Dmytro Karaush и другие авторы). Это свободная программа под GNU GPL v3 или более поздней версии; она предоставляется без каких-либо гарантий. Вы вправе распространять её на условиях этой лицензии. Текст лицензии и исходный код — на странице «Лицензии».

### 11.4. Оферта и условия сервиса

- Добавить пункт: сторонние открытые компоненты (TinyASR, Silero VAD и др.) предоставляются на условиях их собственных лицензий (ссылка на страницу «Лицензии»), и ограничения оферты на них не распространяются.
- Условия не должны запрещать копирование, изучение или модификацию GPL-компонентов. [§10][gpl-s10]: *"You may not impose any further restrictions on the exercise of the rights granted or affirmed under this License."* Запреты на «обратную разработку» в текущем репозитории не найдены; сама оферта, видимо, живёт вне репозитория — проверить.

---

## Что требует юриста

1. **Граница объединённой работы:**
   - (a) обвязка воркера: составляет ли она с WASM одно произведение по праву РФ и по праву страны правообладателя;
   - (b) отдельный ли «arm's length» SPA, который собран тем же Vite и отдаётся с того же origin. Позиция FSF не является нормой; судебной практики по WASM нет.
2. **Охраноспособность весов модели** как объекта авторского права (или иного) и, соответственно, сила условий GPL в отношении `.tzf.gz`; что считать их «source» в смысле §1.
3. **Достаточность §6(d)** со ссылкой на GitHub и HF третьих лиц против собственного зеркала, в том числе 265 МБ чекпойнта; срок обязанности хранить исходники после прекращения раздачи.
4. **Кто правообладатель:**
   - Dmytro Karaush лично, работодатель или Telegram (HF-организация TelegramMessenger);
   - роль контрибьюторов (bigbruno, morethanwords, miletskiy) — для варианта C и для текста уведомления.
5. **Применимое право** при иностранном правообладателе и исполнимость GPL (англоязычной) как открытой лицензии по ст. 1286.1 ГК РФ; размер возможной компенсации по ст. 1301.
6. **CC BY 3.0 и YODAS:**
   - является ли модель «Adaptation»;
   - расхождение `CC-BY-3.0` (описание) и `cc-by-4.0` (метаданные карточки);
   - условия YouTube для исходных видео.
7. **Вариант D:** правовые последствия передачи аудио на сервер (персональные данные и согласие), если рассматривать этот вариант.
8. **Текст оферты:** отсутствие «further restrictions» на GPL-компоненты (§10) и корректная оговорка о стороннем ПО.

---

## Источники

Примечание о доступе: `www.gnu.org` из сети, где шло исследование, не открывался (таймаут). Текст GPLv3 сверялся по файлу [`LICENSE`][t-license] апстрима — это стандартный текст GPLv3 от 29.06.2007. GPL FAQ получен зеркальной загрузкой страницы `gnu.org/licenses/gpl-faq.html` (через r.jina.ai) с сохранением якорей. Ссылки ниже ведут на оригиналы.

**GPL и FSF**
- `gpl-s0` — <https://www.gnu.org/licenses/gpl-3.0.html#section0> — GPLv3 §0 Definitions
- `gpl-s1` — <https://www.gnu.org/licenses/gpl-3.0.html#section1> — §1 Source Code
- `gpl-s2` — <https://www.gnu.org/licenses/gpl-3.0.html#section2> — §2 Basic Permissions
- `gpl-s4` — <https://www.gnu.org/licenses/gpl-3.0.html#section4> — §4 Conveying Verbatim Copies
- `gpl-s5` — <https://www.gnu.org/licenses/gpl-3.0.html#section5> — §5 Conveying Modified Source Versions
- `gpl-s6` — <https://www.gnu.org/licenses/gpl-3.0.html#section6> — §6 Conveying Non-Source Forms
- `gpl-s7` — <https://www.gnu.org/licenses/gpl-3.0.html#section7> — §7 Additional Terms
- `gpl-s8` — <https://www.gnu.org/licenses/gpl-3.0.html#section8> — §8 Termination
- `gpl-s9` — <https://www.gnu.org/licenses/gpl-3.0.html#section9> — §9 Acceptance
- `gpl-s10` — <https://www.gnu.org/licenses/gpl-3.0.html#section10> — §10 Automatic Licensing
- `faq-v3MakingAvailable` — <https://www.gnu.org/licenses/gpl-faq.html#v3MakingAvailable>
- `faq-UnreleasedMods` — <https://www.gnu.org/licenses/gpl-faq.html#UnreleasedMods>
- `faq-UnchangedJustBinary` — <https://www.gnu.org/licenses/gpl-faq.html#UnchangedJustBinary>
- `faq-SourceAndBinaryOnDifferentSites` — <https://www.gnu.org/licenses/gpl-faq.html#SourceAndBinaryOnDifferentSites>
- `faq-AnonFTPAndSendSources` — <https://www.gnu.org/licenses/gpl-faq.html#AnonFTPAndSendSources>
- `faq-SourceInCVS` — <https://www.gnu.org/licenses/gpl-faq.html#SourceInCVS>
- `faq-MustSourceBuildToMatchExactHashOfBinary` — <https://www.gnu.org/licenses/gpl-faq.html#MustSourceBuildToMatchExactHashOfBinary>
- `faq-GPLPlugins` — <https://www.gnu.org/licenses/gpl-faq.html#GPLPlugins>
- `faq-NFUseGPLPlugins` — <https://www.gnu.org/licenses/gpl-faq.html#NFUseGPLPlugins>
- `faq-MereAggregation` — <https://www.gnu.org/licenses/gpl-faq.html#MereAggregation>
- `faq-LinkingWithGPL` — <https://www.gnu.org/licenses/gpl-faq.html#LinkingWithGPL>
- `faq-SwitchToLGPL` — <https://www.gnu.org/licenses/gpl-faq.html#SwitchToLGPL>
- `faq-IfLibraryIsGPL` — <https://www.gnu.org/licenses/gpl-faq.html#IfLibraryIsGPL>
- `faq-IfInterpreterIsGPL` — <https://www.gnu.org/licenses/gpl-faq.html#IfInterpreterIsGPL>
- `faq-GPLInProprietarySystem` — <https://www.gnu.org/licenses/gpl-faq.html#GPLInProprietarySystem>
- `faq-GPLWrapper` — <https://www.gnu.org/licenses/gpl-faq.html#GPLWrapper>
- `faq-WhatCaseIsOutputGPL` — <https://www.gnu.org/licenses/gpl-faq.html#WhatCaseIsOutputGPL>
- `faq-GPLOutput` — <https://www.gnu.org/licenses/gpl-faq.html#GPLOutput>
- `faq-GPLOtherThanSoftware` — <https://www.gnu.org/licenses/gpl-faq.html#GPLOtherThanSoftware>
- `faq-NonvisualLegalNotices` — <https://www.gnu.org/licenses/gpl-faq.html#NonvisualLegalNotices>
- `fsf-ml` — <https://www.fsf.org/news/fsf-is-working-on-freedom-in-machine-learning-applications> — FSF, «FSF is working on freedom in machine learning applications» (22.10.2024)

**TinyASR (апстрим, закреплённый коммит)**
- `t-tree` — <https://github.com/dkaraush/tinyasr/tree/39021c5372df3d311c9968583c60331e03ab097b>
- `t-readme-license` — <https://github.com/dkaraush/tinyasr/blob/39021c5372df3d311c9968583c60331e03ab097b/README.md#license>
- `t-license` — <https://github.com/dkaraush/tinyasr/blob/39021c5372df3d311c9968583c60331e03ab097b/LICENSE>
- `t-cargo` — <https://github.com/dkaraush/tinyasr/blob/39021c5372df3d311c9968583c60331e03ab097b/Cargo.toml>
- `t-build` — <https://github.com/dkaraush/tinyasr/blob/39021c5372df3d311c9968583c60331e03ab097b/web/build.sh>
- `t-wasm-cargo` — <https://github.com/dkaraush/tinyasr/blob/39021c5372df3d311c9968583c60331e03ab097b/web/wasm/Cargo.toml>
- `t-wasm-lib` — <https://github.com/dkaraush/tinyasr/blob/39021c5372df3d311c9968583c60331e03ab097b/web/wasm/src/lib.rs>
- `t-commits` — <https://api.github.com/repos/dkaraush/tinyasr/commits?sha=39021c5372df3d311c9968583c60331e03ab097b&per_page=100>
- `t-contributors` — <https://api.github.com/repos/dkaraush/tinyasr/contributors>
- `gh-dkaraush` — <https://api.github.com/users/dkaraush>
- `hf-card` — <https://huggingface.co/TelegramMessenger/TinyASR>
- `hf-api` — <https://huggingface.co/api/models/TelegramMessenger/TinyASR>
- `hf-tree-models` — <https://huggingface.co/api/models/TelegramMessenger/TinyASR/tree/main/models>
- `hf-tree-ckpt` — <https://huggingface.co/api/models/TelegramMessenger/TinyASR/tree/main/checkpoints/float32/en-ru-uk>
- `hf-ckpt-readme` — <https://huggingface.co/TelegramMessenger/TinyASR/blob/main/checkpoints/README.md>
- `hf-train-readme` — <https://huggingface.co/TelegramMessenger/TinyASR/blob/main/train/README.md>

**Сторонние компоненты**
- `silero-license` — <https://github.com/snakers4/silero-vad/blob/master/LICENSE>
- `silero-readme` — <https://github.com/snakers4/silero-vad/blob/master/README.md>
- `silero-data` — <https://github.com/snakers4/silero-vad/tree/master/src/silero_vad/data>
- `yodas3-card` — <https://huggingface.co/datasets/espnet/yodas3>
- `ccby3-legal` — <https://creativecommons.org/licenses/by/3.0/legalcode>
- `rust-copyright` — <https://github.com/rust-lang/rust/blob/master/COPYRIGHT>

**Право РФ** (КонсультантПлюс, ГК РФ часть 4, редакция на дату исследования)
- `gk-1261` — <https://www.consultant.ru/document/cons_doc_LAW_64629/ce1359ed5b9bd99896d7a496c7887e7c223a2cbc/> — ст. 1261 «Программы для ЭВМ»
- `gk-1270` — <https://www.consultant.ru/document/cons_doc_LAW_64629/dffcf0b87b80ff38f430dc822a0074e76ccd41a0/> — ст. 1270 «Исключительное право на произведение»
- `gk-1286-1` — <https://www.consultant.ru/document/cons_doc_LAW_64629/e0c0d28fc67b7998751c3a7f98f6be9dfb789911/> — ст. 1286.1 «Открытая лицензия…»
- `gk-1301` — <https://www.consultant.ru/document/cons_doc_LAW_64629/c2f79b53ce582e92680379e2ebd23eeb9fb7855a/> — ст. 1301 «Ответственность за нарушение исключительного права на произведение»

[gpl-s0]: https://www.gnu.org/licenses/gpl-3.0.html#section0
[gpl-s1]: https://www.gnu.org/licenses/gpl-3.0.html#section1
[gpl-s2]: https://www.gnu.org/licenses/gpl-3.0.html#section2
[gpl-s4]: https://www.gnu.org/licenses/gpl-3.0.html#section4
[gpl-s5]: https://www.gnu.org/licenses/gpl-3.0.html#section5
[gpl-s6]: https://www.gnu.org/licenses/gpl-3.0.html#section6
[gpl-s7]: https://www.gnu.org/licenses/gpl-3.0.html#section7
[gpl-s8]: https://www.gnu.org/licenses/gpl-3.0.html#section8
[gpl-s9]: https://www.gnu.org/licenses/gpl-3.0.html#section9
[gpl-s10]: https://www.gnu.org/licenses/gpl-3.0.html#section10
[faq-v3MakingAvailable]: https://www.gnu.org/licenses/gpl-faq.html#v3MakingAvailable
[faq-UnreleasedMods]: https://www.gnu.org/licenses/gpl-faq.html#UnreleasedMods
[faq-UnchangedJustBinary]: https://www.gnu.org/licenses/gpl-faq.html#UnchangedJustBinary
[faq-SourceAndBinaryOnDifferentSites]: https://www.gnu.org/licenses/gpl-faq.html#SourceAndBinaryOnDifferentSites
[faq-AnonFTPAndSendSources]: https://www.gnu.org/licenses/gpl-faq.html#AnonFTPAndSendSources
[faq-SourceInCVS]: https://www.gnu.org/licenses/gpl-faq.html#SourceInCVS
[faq-MustSourceBuildToMatchExactHashOfBinary]: https://www.gnu.org/licenses/gpl-faq.html#MustSourceBuildToMatchExactHashOfBinary
[faq-GPLPlugins]: https://www.gnu.org/licenses/gpl-faq.html#GPLPlugins
[faq-NFUseGPLPlugins]: https://www.gnu.org/licenses/gpl-faq.html#NFUseGPLPlugins
[faq-MereAggregation]: https://www.gnu.org/licenses/gpl-faq.html#MereAggregation
[faq-LinkingWithGPL]: https://www.gnu.org/licenses/gpl-faq.html#LinkingWithGPL
[faq-SwitchToLGPL]: https://www.gnu.org/licenses/gpl-faq.html#SwitchToLGPL
[faq-IfLibraryIsGPL]: https://www.gnu.org/licenses/gpl-faq.html#IfLibraryIsGPL
[faq-IfInterpreterIsGPL]: https://www.gnu.org/licenses/gpl-faq.html#IfInterpreterIsGPL
[faq-GPLInProprietarySystem]: https://www.gnu.org/licenses/gpl-faq.html#GPLInProprietarySystem
[faq-GPLWrapper]: https://www.gnu.org/licenses/gpl-faq.html#GPLWrapper
[faq-WhatCaseIsOutputGPL]: https://www.gnu.org/licenses/gpl-faq.html#WhatCaseIsOutputGPL
[faq-GPLOutput]: https://www.gnu.org/licenses/gpl-faq.html#GPLOutput
[faq-GPLOtherThanSoftware]: https://www.gnu.org/licenses/gpl-faq.html#GPLOtherThanSoftware
[faq-NonvisualLegalNotices]: https://www.gnu.org/licenses/gpl-faq.html#NonvisualLegalNotices
[fsf-ml]: https://www.fsf.org/news/fsf-is-working-on-freedom-in-machine-learning-applications
[t-tree]: https://github.com/dkaraush/tinyasr/tree/39021c5372df3d311c9968583c60331e03ab097b
[t-readme-license]: https://github.com/dkaraush/tinyasr/blob/39021c5372df3d311c9968583c60331e03ab097b/README.md#license
[t-license]: https://github.com/dkaraush/tinyasr/blob/39021c5372df3d311c9968583c60331e03ab097b/LICENSE
[t-cargo]: https://github.com/dkaraush/tinyasr/blob/39021c5372df3d311c9968583c60331e03ab097b/Cargo.toml
[t-build]: https://github.com/dkaraush/tinyasr/blob/39021c5372df3d311c9968583c60331e03ab097b/web/build.sh
[t-wasm-cargo]: https://github.com/dkaraush/tinyasr/blob/39021c5372df3d311c9968583c60331e03ab097b/web/wasm/Cargo.toml
[t-wasm-lib]: https://github.com/dkaraush/tinyasr/blob/39021c5372df3d311c9968583c60331e03ab097b/web/wasm/src/lib.rs
[t-commits]: https://api.github.com/repos/dkaraush/tinyasr/commits?sha=39021c5372df3d311c9968583c60331e03ab097b&per_page=100
[t-contributors]: https://api.github.com/repos/dkaraush/tinyasr/contributors
[gh-dkaraush]: https://api.github.com/users/dkaraush
[hf-card]: https://huggingface.co/TelegramMessenger/TinyASR
[hf-api]: https://huggingface.co/api/models/TelegramMessenger/TinyASR
[hf-tree-models]: https://huggingface.co/api/models/TelegramMessenger/TinyASR/tree/main/models
[hf-tree-ckpt]: https://huggingface.co/api/models/TelegramMessenger/TinyASR/tree/main/checkpoints/float32/en-ru-uk
[hf-ckpt-readme]: https://huggingface.co/TelegramMessenger/TinyASR/blob/main/checkpoints/README.md
[hf-train-readme]: https://huggingface.co/TelegramMessenger/TinyASR/blob/main/train/README.md
[silero-license]: https://github.com/snakers4/silero-vad/blob/master/LICENSE
[silero-readme]: https://github.com/snakers4/silero-vad/blob/master/README.md
[silero-data]: https://github.com/snakers4/silero-vad/tree/master/src/silero_vad/data
[yodas3-card]: https://huggingface.co/datasets/espnet/yodas3
[ccby3-legal]: https://creativecommons.org/licenses/by/3.0/legalcode
[rust-copyright]: https://github.com/rust-lang/rust/blob/master/COPYRIGHT
[gk-1261]: https://www.consultant.ru/document/cons_doc_LAW_64629/ce1359ed5b9bd99896d7a496c7887e7c223a2cbc/
[gk-1270]: https://www.consultant.ru/document/cons_doc_LAW_64629/dffcf0b87b80ff38f430dc822a0074e76ccd41a0/
[gk-1286-1]: https://www.consultant.ru/document/cons_doc_LAW_64629/e0c0d28fc67b7998751c3a7f98f6be9dfb789911/
[gk-1301]: https://www.consultant.ru/document/cons_doc_LAW_64629/c2f79b53ce582e92680379e2ebd23eeb9fb7855a/
