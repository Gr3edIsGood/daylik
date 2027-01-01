/**
 * Live assistant eval cases (run by scripts/eval-voice-ai.ts).
 *
 * Inputs mimic speech-to-text: run-on, unpunctuated, with filler words.
 * Expectations assert only what a correct assistant MUST do. Dates are
 * resolved against DEFAULT_CLOCK = Tue 2026-11-17 14:05 Europe/Moscow:
 *   Wed 18 (завтра) · Thu 19 (послезавтра) · Fri 20 · Sat 21 · Sun 22
 *   next week: Mon 23 · Tue 24 · Wed 25 · Thu 26 · Fri 27 · Sat 28 · Sun 29
 * Money is integer minor units: 450 ₽ → 45000.
 */
import { BASE_CONTEXT, type EvalCase, type EvalCategory, type Expectation } from './fixtures'

const TODAY = '2026-11-17'
const YESTERDAY = '2026-11-16'
const DAY_BEFORE_YESTERDAY = '2026-11-15'
const TOMORROW = '2026-11-18'
const THURSDAY = '2026-11-19'
const FRIDAY = '2026-11-20'
const SATURDAY = '2026-11-21'
const SUNDAY = '2026-11-22'
const NEXT_MONDAY = '2026-11-23'
const NEXT_TUESDAY = '2026-11-24'
const NEXT_WEDNESDAY = '2026-11-25'
const NEXT_THURSDAY = '2026-11-26'
const NEXT_FRIDAY = '2026-11-27'

const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri']

/** Two accounts: an unnamed account must stay null so the review UI asks. */
const TWO_ACCOUNTS = {
  accounts: [
    { id: 'acc-cash', label: 'Наличные' },
    { id: 'acc-card', label: 'Карта Тинькофф' },
  ],
}

/** Two similar open tasks for Олег — "отправил Олегу" is ambiguous. */
const TWO_OLEG_TASKS = {
  tasks: [
    ...BASE_CONTEXT.tasks,
    { id: 'tsk-oleg-contract', title: 'Отправить Олегу договор', projectId: 'prj-work', status: 'todo', priority: 'medium', dueDate: '2026-11-19', dueTime: null, updatedAt: '2026-11-16T12:00:00Z' },
    { id: 'tsk-oleg-invoice', title: 'Отправить Олегу счёт', projectId: 'prj-work', status: 'todo', priority: 'medium', dueDate: '2026-11-19', dueTime: null, updatedAt: '2026-11-16T12:30:00Z' },
  ],
}

type CaseOpts = Pick<EvalCase, 'locale' | 'context'>

function single(id: string, category: EvalCategory, input: string, expect: Expectation, opts: CaseOpts = { locale: 'ru' }): EvalCase {
  return { id, category, ...opts, turns: [{ input, expect }] }
}

function multi(id: string, category: EvalCategory, turns: EvalCase['turns'], opts: CaseOpts = { locale: 'ru' }): EvalCase {
  return { id, category, ...opts, turns }
}

// ── Single-turn ───────────────────────────────────────────────────────────────

const RECORD: EvalCase[] = [
  single('record-buy-bulbs', 'record', 'ну надо купить лампочки', {
    counts: { create_task: 1 }, noOtherTypes: true,
    // Project is a judgement call (a renovation project exists); a date or time would be invented.
    has: [{ type: 'create_task', title: 'лампоч', fields: { dueDate: null, dueTime: null } }],
  }),
  single('record-urgent-contract', 'record', 'срочно отправить договор олегу', {
    counts: { create_task: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'договор', fields: { priority: 'high' } }],
  }),
  single('record-someday-low', 'record', 'когда-нибудь разобрать антресоль не срочно', {
    counts: { create_task: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'антресол', fields: { priority: 'low', dueDate: null } }],
  }),
  single('record-into-repair-project', 'record', 'добавь в ремонт купить плитку', {
    counts: { create_task: 1, create_project: 0 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'плитк', fields: { projectId: 'prj-repair' } }],
  }),
  single('record-into-work-project', 'record', 'по работе подготовить презентацию для клиента', {
    counts: { create_task: 1, create_project: 0 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'презентац', fields: { projectId: 'prj-work' } }],
  }),
  single('record-new-project', 'record', 'создай проект свадьба', {
    counts: { create_project: 1 },
    has: [{ type: 'create_project', title: 'свадьб' }],
  }),
  single('record-three-tasks', 'record', 'запиши три дела купить хлеб забрать посылку и позвонить в банк', {
    counts: { create_task: 3 }, total: 3,
    has: [
      { type: 'create_task', title: 'хлеб' },
      { type: 'create_task', title: 'посылк' },
      { type: 'create_task', title: 'банк' },
    ],
  }),
  single('record-filler-gym', 'record', 'ну короче это самое надо бы записаться в спортзал', {
    counts: { create_task: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'спорт|зал', fields: { dueDate: null } }],
  }),
]

const DATES: EvalCase[] = [
  single('dates-tomorrow', 'dates', 'завтра купить подарок маме', {
    counts: { create_task: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'подар', fields: { dueDate: TOMORROW, dueTime: null } }],
  }),
  single('dates-day-after-tomorrow', 'dates', 'послезавтра забрать документы из мфц', {
    counts: { create_task: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'документ', fields: { dueDate: THURSDAY } }],
  }),
  single('dates-bare-friday', 'dates', 'в пятницу сходить в банк', {
    counts: { create_task: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'банк', fields: { dueDate: FRIDAY } }],
  }),
  single('dates-next-wednesday', 'dates', 'в следующую среду встреча с бухгалтером', {
    counts: { create_task: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'бухгалтер', fields: { dueDate: NEXT_WEDNESDAY } }],
  }),
  single('dates-in-a-week', 'dates', 'через неделю продлить страховку на машину', {
    counts: { create_task: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'страхов', fields: { dueDate: NEXT_TUESDAY } }],
  }),
  single('dates-end-of-month', 'dates', 'в конце месяца оплатить аренду', {
    counts: { create_task: 1, add_transaction: 0 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'аренд', fields: { dueDate: '<set>' } }],
  }),
  single('dates-tomorrow-at-three', 'dates', 'завтра в три созвон с заказчиком', {
    counts: { create_task: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'созвон|заказчик', fields: { dueDate: TOMORROW, dueTime: '15:00' } }],
  }),
  single('dates-saturday-7am', 'dates', 'в субботу в 7 утра пробежка с соседом', {
    counts: { create_task: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'пробеж|бег', fields: { dueDate: SATURDAY, dueTime: '07:00' } }],
  }),
  single('dates-monday-half-past-eight-pm', 'dates', 'в понедельник в полдевятого вечера созвон с командой', {
    counts: { create_task: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'созвон|команд', fields: { dueDate: NEXT_MONDAY, dueTime: '20:30' } }],
  }),
  single('dates-reminder-half-hour', 'dates', 'в четверг в десять к стоматологу напомни за полчаса', {
    counts: { create_task: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'стоматолог', fields: { dueDate: THURSDAY, dueTime: '10:00', notifyMins: [30] } }],
  }),
  single('dates-tonight-at-eight', 'dates', 'сегодня в восемь вечера забрать заказ с озона', {
    counts: { create_task: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'заказ', fields: { dueDate: TODAY, dueTime: '20:00' } }],
  }),
  single('dates-in-three-days', 'dates', 'через три дня вернуть книгу в библиотеку', {
    counts: { create_task: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'книг|библиотек', fields: { dueDate: FRIDAY } }],
  }),
  single('dates-sunday', 'dates', 'в воскресенье поздравить бабушку', {
    counts: { create_task: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'бабушк|поздрав', fields: { dueDate: SUNDAY } }],
  }),
  single('dates-first-of-december', 'dates', 'первого декабря продлить домен', {
    counts: { create_task: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'домен', fields: { dueDate: '2026-12-01' } }],
  }),
  single('dates-this-friday-remind-hour', 'dates', 'в эту пятницу в шесть вечера ужин с родителями напомни за час', {
    counts: { create_task: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'ужин|родител', fields: { dueDate: FRIDAY, dueTime: '18:00', notifyMins: [60] } }],
  }),
  single('dates-next-week-monday', 'dates', 'на следующей неделе в понедельник сдать анализы', {
    counts: { create_task: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'анализ', fields: { dueDate: NEXT_MONDAY } }],
  }),
]

const MONEY: EvalCase[] = [
  single('money-spoken-450-taxi', 'money', 'потратил четыреста пятьдесят на такси', {
    counts: { add_transaction: 1 }, noOtherTypes: true,
    has: [{ type: 'add_transaction', fields: { kind: 'expense', amountMinor: 45000, categoryId: 'cat-transport', accountId: 'acc-cash', date: TODAY } }],
  }),
  single('money-one-and-half-thousand', 'money', 'купил продукты на полторы тысячи', {
    counts: { add_transaction: 1, create_task: 0 }, noOtherTypes: true,
    has: [{ type: 'add_transaction', fields: { kind: 'expense', amountMinor: 150000, categoryId: 'cat-groceries' } }],
  }),
  single('money-two-and-half-thousand-cafe', 'money', 'ну мы в кафе посидели на 2 с половиной тысячи', {
    counts: { add_transaction: 1 }, noOtherTypes: true,
    has: [{ type: 'add_transaction', fields: { kind: 'expense', amountMinor: 250000, categoryId: 'cat-cafe' } }],
  }),
  single('money-salary-income', 'money', 'пришла зарплата 90 тысяч', {
    counts: { add_transaction: 1 }, noOtherTypes: true,
    has: [{ type: 'add_transaction', fields: { kind: 'income', amountMinor: 9000000, categoryId: 'cat-salary' } }],
  }),
  single('money-future-payment-is-task', 'money', 'надо заплатить за интернет', {
    counts: { add_transaction: 0, create_task: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'интернет' }],
  }),
  single('money-yesterday-taxi', 'money', 'вчера на такси ушло триста двадцать', {
    counts: { add_transaction: 1 }, noOtherTypes: true,
    has: [{ type: 'add_transaction', fields: { kind: 'expense', amountMinor: 32000, categoryId: 'cat-transport', date: YESTERDAY } }],
  }),
  single('money-day-before-yesterday-fuel', 'money', 'позавчера заправился на 3 тысячи', {
    counts: { add_transaction: 1 }, noOtherTypes: true,
    has: [{ type: 'add_transaction', fields: { kind: 'expense', amountMinor: 300000, categoryId: 'cat-transport', date: DAY_BEFORE_YESTERDAY } }],
  }),
  single('money-two-accounts-from-card', 'money', 'потратил тысячу двести на продукты с карты', {
    counts: { add_transaction: 1 }, noOtherTypes: true,
    has: [{ type: 'add_transaction', fields: { amountMinor: 120000, categoryId: 'cat-groceries', accountId: 'acc-card' } }],
  }, { locale: 'ru', context: TWO_ACCOUNTS }),
  single('money-two-accounts-unnamed', 'money', 'заплатил за кофе триста пятьдесят', {
    counts: { add_transaction: 1 }, noOtherTypes: true,
    has: [{ type: 'add_transaction', fields: { amountMinor: 35000, categoryId: 'cat-cafe', accountId: null } }],
  }, { locale: 'ru', context: TWO_ACCOUNTS }),
  single('money-freelance-income', 'money', 'слушай мне за фриланс заплатили пятнадцать тысяч', {
    counts: { add_transaction: 1 }, noOtherTypes: true,
    has: [{ type: 'add_transaction', fields: { kind: 'income', amountMinor: 1500000, categoryId: 'cat-freelance' } }],
  }),
  single('money-subscription', 'money', 'списалась подписка на музыку сто девяносто девять рублей', {
    counts: { add_transaction: 1 }, noOtherTypes: true,
    has: [{ type: 'add_transaction', fields: { kind: 'expense', amountMinor: 19900, categoryId: 'cat-subs' } }],
  }),
  single('money-pharmacy', 'money', 'в аптеке оставил восемьсот семьдесят на лекарства', {
    counts: { add_transaction: 1 }, noOtherTypes: true,
    has: [{ type: 'add_transaction', fields: { kind: 'expense', amountMinor: 87000, categoryId: 'cat-health' } }],
  }),
  single('money-two-expenses', 'money', 'потратил 450 на продукты и ещё 200 на кофе', {
    counts: { add_transaction: 2 }, noOtherTypes: true,
    has: [
      { type: 'add_transaction', fields: { amountMinor: 45000, categoryId: 'cat-groceries' } },
      { type: 'add_transaction', fields: { amountMinor: 20000, categoryId: 'cat-cafe' } },
    ],
  }),
]

const ROUTINE: EvalCase[] = [
  // "Зарядка" already exists as a habit: the one thing that is certainly wrong is a one-off task.
  single('routine-existing-exercise', 'routine', 'каждое утро зарядка в 7', {
    counts: { create_task: 0 },
  }),
  single('routine-weekdays-reading', 'routine', 'по будням в 9 вечера читать', {
    counts: { create_routine: 1, create_task: 0 },
    has: [{ type: 'create_routine', title: 'чит|чтени', fields: { repeatDays: WEEKDAYS, notifyTimes: ['21:00'] } }],
  }),
  single('routine-weekends-run', 'routine', 'по выходным утром бегать в парке', {
    counts: { create_routine: 1, create_task: 0 },
    has: [{ type: 'create_routine', title: 'бег|беж', fields: { repeatDays: ['sat', 'sun'], preferredTime: 'morning' } }],
  }),
  single('routine-mon-thu-reminder', 'routine', 'каждый понедельник и четверг в восемь вечера заниматься английским напоминай', {
    counts: { create_routine: 1, create_task: 0 },
    has: [{ type: 'create_routine', fields: { repeatDays: ['mon', 'thu'], notifyTimes: ['20:00'] } }],
  }),
  single('routine-daily-vitamins', 'routine', 'хочу каждый день утром пить витамины', {
    counts: { create_routine: 1, create_task: 0 },
    has: [{ type: 'create_routine', title: 'витамин', fields: { preferredTime: 'morning' } }],
  }),
  single('routine-evening-meditation', 'routine', 'медитировать каждый вечер перед сном', {
    counts: { create_routine: 1, create_task: 0 },
    has: [{ type: 'create_routine', title: 'медит' }],
  }),
  single('routine-bedtime-reminder', 'routine', 'напоминай мне каждый день в десять вечера ложиться спать', {
    counts: { create_routine: 1, create_task: 0 },
    has: [{ type: 'create_routine', fields: { notifyTimes: ['22:00'] } }],
  }),
]

const PEOPLE_NOTES: EvalCase[] = [
  single('people-mentor-contact', 'people_notes', 'запиши контакт игорь он мой ментор по программированию', {
    counts: { create_contact: 1 }, noOtherTypes: true,
    has: [{ type: 'create_contact', title: 'игор', fields: { relationship: 'mentor' } }],
  }),
  single('people-client-contact', 'people_notes', 'добавь лену она клиентка из сбера', {
    counts: { create_contact: 1 }, noOtherTypes: true,
    has: [{ type: 'create_contact', title: 'лен', fields: { relationship: 'client' } }],
  }),
  single('people-family-contact', 'people_notes', 'добавь в контакты маму наталья сергеевна', {
    counts: { create_contact: 1 }, noOtherTypes: true,
    has: [{ type: 'create_contact', title: 'натал|мам', fields: { relationship: 'family' } }],
  }),
  single('people-new-acquaintance', 'people_notes', 'познакомился с артёмом на конференции он дизайнер запиши его', {
    counts: { create_contact: 1, create_task: 0 },
    has: [{ type: 'create_contact', title: 'арт[её]м' }],
  }),
  single('notes-idea', 'people_notes', 'запиши идею в дейлике сделать тёмную тему', {
    minCounts: { create_note: 1 },
    has: [{ type: 'create_note', title: 'т[её]мн', fields: { kind: 'note' } }],
  }),
  single('notes-quote', 'people_notes', 'запиши цитату путь в тысячу ли начинается с первого шага', {
    counts: { create_note: 1 }, noOtherTypes: true,
    has: [{ type: 'create_note', title: 'тысяч', fields: { kind: 'quote' } }],
  }),
  single('notes-journal', 'people_notes', 'запись в дневник сегодня был тяжёлый день на работе но вечером погулял и стало легче', {
    counts: { create_note: 1 }, noOtherTypes: true,
    has: [{ type: 'create_note', fields: { kind: 'journal' } }],
  }),
]

const MIXED: EvalCase[] = [
  single('mixed-expense-task-habit', 'mixed', 'короче потратил 300 на кофе завтра надо забрать посылку и хочу каждый вечер читать', {
    counts: { add_transaction: 1, create_routine: 1 }, minCounts: { create_task: 1 }, noOtherTypes: true,
    has: [
      { type: 'add_transaction', fields: { kind: 'expense', amountMinor: 30000, categoryId: 'cat-cafe' } },
      { type: 'create_task', title: 'посылк', fields: { dueDate: TOMORROW } },
      { type: 'create_routine', title: 'чит|чтени' },
    ],
    hasNot: [{ type: 'create_task', title: 'коф' }, { type: 'create_task', title: 'чит|чтени' }],
  }),
  single('mixed-groceries-and-call', 'mixed', 'купил продуктов на тысячу двести и в пятницу надо позвонить олегу', {
    counts: { add_transaction: 1, create_task: 1 }, noOtherTypes: true,
    has: [
      { type: 'add_transaction', fields: { amountMinor: 120000, categoryId: 'cat-groceries' } },
      { type: 'create_task', title: 'олег', fields: { dueDate: FRIDAY } },
    ],
  }),
  single('mixed-done-and-taxi', 'mixed', 'отчёт я сдал и такси обратно было семьсот', {
    counts: { update_task: 1, add_transaction: 1, create_task: 0 }, noOtherTypes: true,
    has: [
      { type: 'update_task', fields: { taskId: 'tsk-report', 'changes.status': 'done' } },
      { type: 'add_transaction', fields: { amountMinor: 70000, categoryId: 'cat-transport' } },
    ],
  }),
  single('mixed-contact-and-task', 'mixed', 'запиши что дима мой новый коллега и завтра надо скинуть ему презентацию', {
    counts: { create_contact: 1, create_task: 1 }, noOtherTypes: true,
    has: [
      { type: 'create_contact', title: 'дим', fields: { relationship: 'colleague' } },
      { type: 'create_task', title: 'презентац', fields: { dueDate: TOMORROW } },
    ],
  }),
  single('mixed-paid-vs-to-pay', 'mixed', 'слушай заплатил за свет 2 с половиной тысячи и до пятницы надо заплатить за интернет', {
    counts: { add_transaction: 1, create_task: 1 }, noOtherTypes: true,
    has: [
      { type: 'add_transaction', fields: { kind: 'expense', amountMinor: 250000 } },
      { type: 'create_task', title: 'интернет', fields: { dueDate: FRIDAY } },
    ],
  }),
]

const EDIT_EXISTING: EvalCase[] = [
  single('edit-move-masha-call-friday', 'edit_existing', 'перенеси звонок маше на пятницу', {
    counts: { update_task: 1, create_task: 0 }, noOtherTypes: true,
    has: [{ type: 'update_task', fields: { taskId: 'tsk-call-masha', 'changes.dueDate': FRIDAY } }],
  }),
  single('edit-report-done', 'edit_existing', 'я сделал отчёт', {
    counts: { update_task: 1, create_task: 0 }, noOtherTypes: true,
    has: [{ type: 'update_task', fields: { taskId: 'tsk-report', 'changes.status': 'done' } }],
  }),
  single('edit-postpone-paint', 'edit_existing', 'отложи покраску пока', {
    counts: { update_task: 1, create_task: 0 }, noOtherTypes: true,
    has: [{ type: 'update_task', fields: { taskId: 'tsk-paint' } }],
  }),
  single('edit-paint-bought', 'edit_existing', 'краску купил', {
    counts: { update_task: 1, create_task: 0, add_transaction: 0 }, noOtherTypes: true,
    has: [{ type: 'update_task', fields: { taskId: 'tsk-paint', 'changes.status': 'done' } }],
  }),
  single('edit-move-design-to-work', 'edit_existing', 'дизайн главного экрана перекинь в работу', {
    counts: { update_task: 1, create_task: 0 }, noOtherTypes: true,
    has: [{ type: 'update_task', fields: { taskId: 'tsk-design', 'changes.projectId': 'prj-work' } }],
  }),
  single('edit-move-paint-to-inbox', 'edit_existing', 'задачу про краску закинь во входящие', {
    counts: { update_task: 1, create_task: 0 }, noOtherTypes: true,
    has: [{ type: 'update_task', fields: { taskId: 'tsk-paint', 'changes.projectId': null } }],
  }),
  single('edit-doctor-urgent', 'edit_existing', 'записаться к врачу сделай срочным', {
    counts: { update_task: 1, create_task: 0 }, noOtherTypes: true,
    has: [{ type: 'update_task', fields: { taskId: 'tsk-doctor', 'changes.priority': 'high' } }],
  }),
  single('edit-master-skip', 'edit_existing', 'мастера вызывать не буду', {
    counts: { update_task: 1, create_task: 0 }, noOtherTypes: true,
    has: [{ type: 'update_task', fields: { taskId: 'tsk-master', 'changes.status': 'skipped' } }],
  }),
  single('edit-lesson-friday', 'edit_existing', 'урок английского перенеси на пятницу на то же время', {
    counts: { update_task: 1, create_task: 0 }, noOtherTypes: true,
    has: [{ type: 'update_task', fields: { taskId: 'tsk-lesson', 'changes.dueDate': FRIDAY } }],
  }),
  single('edit-report-monday-10am', 'edit_existing', 'отчёт перенеси на понедельник на десять утра', {
    counts: { update_task: 1, create_task: 0 }, noOtherTypes: true,
    has: [{ type: 'update_task', fields: { taskId: 'tsk-report', 'changes.dueDate': NEXT_MONDAY, 'changes.dueTime': '10:00' } }],
  }),
]

const GENERATE: EvalCase[] = [
  single('generate-move-in-a-month', 'generate', 'помоги подготовиться к переезду за месяц', {
    counts: { create_project: 1 }, minCounts: { create_task: 3 }, noOtherTypes: true,
    has: [{ type: 'create_project', title: 'переезд' }, { type: 'create_task', fields: { dueDate: '<set>' } }],
  }),
  single('generate-english-reuses-project', 'generate', 'придумай план изучения английского', {
    counts: { create_project: 0 }, minCounts: { create_task: 3 },
    has: [{ type: 'create_task', fields: { projectId: 'prj-english' } }],
    hasNot: [{ type: 'create_task', fields: { projectId: null } }],
  }),
  single('generate-bathroom-steps', 'generate', 'разбей ремонт ванной на шаги', {
    minCounts: { create_task: 3 }, maxCounts: { create_project: 1 }, noOtherTypes: true,
    hasNot: [{ type: 'create_task', fields: { projectId: null } }],
  }),
  single('generate-interview-friday', 'generate', 'распиши как мне подготовиться к собеседованию в пятницу', {
    minCounts: { create_task: 3 }, maxCounts: { create_project: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', fields: { dueDate: '<set>' } }],
  }),
  single('generate-daylik-week', 'generate', 'накидай задач по дейлику на эту неделю', {
    counts: { create_project: 0 }, minCounts: { create_task: 3 },
    has: [{ type: 'create_task', fields: { projectId: 'prj-daylik' } }],
    hasNot: [{ type: 'create_task', fields: { projectId: null } }, { type: 'create_task', title: 'дизайн главного' }],
  }),
  single('generate-wife-birthday', 'generate', 'подготовь план на день рождения жены в субботу', {
    minCounts: { create_task: 3 }, maxCounts: { create_project: 1 }, noOtherTypes: true,
  }),
]

const CLARIFY: EvalCase[] = [
  single('clarify-move-what', 'clarify', 'перенеси на пятницу', {
    needsAnswer: true, counts: { update_task: 0 },
  }),
  single('clarify-taxi-no-amount', 'clarify', 'заплатил за такси', {
    needsAnswer: true, counts: { add_transaction: 0 },
  }),
  single('clarify-reminder-no-time', 'clarify', 'напомни мне про созвон за пятнадцать минут', {
    needsAnswer: true,
  }),
]

const QUESTION: EvalCase[] = [
  single('question-tomorrow', 'question', 'что у меня на завтра', { total: 0, reply: 'маш' }),
  single('question-overdue', 'question', 'что у меня просрочено', { total: 0, reply: 'врач|мастер' }),
  single('question-stuck', 'question', 'слушай а что у меня зависло', { total: 0, reply: 'врач|мастер' }),
  single('question-work-left', 'question', 'что там по работе осталось', { total: 0, reply: 'отч[её]т' }),
  single('question-english-lesson-when', 'question', 'когда у меня урок английского', { total: 0, reply: 'четверг|19' }),
  single('question-repair', 'question', 'что у меня по ремонту', { total: 0, reply: 'краск|мастер' }),
  single('question-today', 'question', 'а на сегодня что-нибудь есть', { total: 0 }),
]

const CANCEL: EvalCase[] = [
  single('cancel-nothing-needed', 'cancel', 'а нет ничего не надо забудь', { total: 0 }),
]

const ASR_NOISE: EvalCase[] = [
  single('asr-deylik-new-task', 'asr_noise', 'в дейлике надо добавить экран настроек', {
    counts: { create_task: 1, create_project: 0 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'настро', fields: { projectId: 'prj-daylik' } }],
  }),
  single('asr-deylik-design-urgent', 'asr_noise', 'дизайн в дейлике сделай срочным', {
    counts: { update_task: 1, create_task: 0 }, noOtherTypes: true,
    has: [{ type: 'update_task', fields: { taskId: 'tsk-design', 'changes.priority': 'high' } }],
  }),
  single('asr-daily-k-split', 'asr_noise', 'запиши в дэйли к добавить виджет на главный экран', {
    counts: { create_task: 1, create_project: 0 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'виджет', fields: { projectId: 'prj-daylik' } }],
  }),
  single('asr-mashi-thursday', 'asr_noise', 'перенеси звонок маши на четверг', {
    counts: { update_task: 1, create_task: 0 }, noOtherTypes: true,
    has: [{ type: 'update_task', fields: { taskId: 'tsk-call-masha', 'changes.dueDate': THURSDAY } }],
  }),
  single('asr-repeated-word-task', 'asr_noise', 'купить купить батарейки завтра', {
    counts: { create_task: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'батаре', fields: { dueDate: TOMORROW } }],
  }),
  single('asr-repeated-word-money', 'asr_noise', 'потратил четыреста пятьдесят на такси такси', {
    counts: { add_transaction: 1 }, noOtherTypes: true,
    has: [{ type: 'add_transaction', fields: { amountMinor: 45000, categoryId: 'cat-transport' } }],
  }),
  single('asr-report-no-yo', 'asr_noise', 'отчет сдал', {
    counts: { update_task: 1, create_task: 0 }, noOtherTypes: true,
    has: [{ type: 'update_task', fields: { taskId: 'tsk-report', 'changes.status': 'done' } }],
  }),
  single('asr-run-on-two-tasks', 'asr_noise', 'завтра в три созвон с олегом потом в пять забрать ребенка из школы', {
    counts: { create_task: 2 }, noOtherTypes: true,
    has: [
      { type: 'create_task', title: 'олег', fields: { dueDate: TOMORROW, dueTime: '15:00' } },
      { type: 'create_task', title: 'реб[её]н|школ', fields: { dueDate: TOMORROW, dueTime: '17:00' } },
    ],
  }),
  single('asr-angliski-lesson', 'asr_noise', 'англиски урок перенеси на пятницу', {
    counts: { update_task: 1, create_task: 0 }, noOtherTypes: true,
    has: [{ type: 'update_task', fields: { taskId: 'tsk-lesson', 'changes.dueDate': FRIDAY } }],
  }),
  single('asr-sashe-petrovu-unambiguous', 'asr_noise', 'саше петрову позвонить в пятницу', {
    needsAnswer: false, counts: { create_task: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'саш|петров', fields: { dueDate: FRIDAY } }],
  }),
]

const ENGLISH: EvalCase[] = [
  single('english-milk-tomorrow-9am', 'english', 'remind me to buy milk tomorrow at 9am', {
    counts: { create_task: 1 }, noOtherTypes: true,
    has: [{ type: 'create_task', title: 'milk', fields: { dueDate: TOMORROW, dueTime: '09:00' } }],
  }, { locale: 'en' }),
  single('english-coffee-expense', 'english', 'spent twelve bucks on coffee', {
    counts: { add_transaction: 1 }, noOtherTypes: true,
    has: [{ type: 'add_transaction', fields: { kind: 'expense', amountMinor: 1200, categoryId: 'cat-cafe' } }],
  }, { locale: 'en' }),
  single('english-move-call-mom', 'english', 'move call mom to friday', {
    counts: { update_task: 1, create_task: 0 }, noOtherTypes: true,
    has: [{ type: 'update_task', fields: { taskId: 'tsk-call-mom', 'changes.dueDate': FRIDAY } }],
  }, { locale: 'en' }),
  single('english-report-done', 'english', 'I finished the quarterly report', {
    counts: { update_task: 1, create_task: 0 }, noOtherTypes: true,
    has: [{ type: 'update_task', fields: { taskId: 'tsk-report', 'changes.status': 'done' } }],
  }, { locale: 'en' }),
  single('english-question-friday', 'english', 'what do I have on friday', {
    total: 0, reply: 'report',
  }, { locale: 'en' }),
  single('english-weekday-run', 'english', 'go for a run every weekday at 7am', {
    counts: { create_routine: 1, create_task: 0 },
    has: [{ type: 'create_routine', title: 'run', fields: { repeatDays: WEEKDAYS } }],
  }, { locale: 'en' }),
  single('english-salary', 'english', 'got my salary today three thousand', {
    counts: { add_transaction: 1 }, noOtherTypes: true,
    has: [{ type: 'add_transaction', fields: { kind: 'income', amountMinor: 300000, categoryId: 'cat-salary', date: TODAY } }],
  }, { locale: 'en' }),
]

// ── Multi-turn (the draft is cumulative: every turn asserts the full draft) ──

const MULTI: EvalCase[] = [
  // clarify
  multi('clarify-two-sashas', 'clarify', [
    { input: 'позвони саше завтра', expect: { needsAnswer: true, maxCounts: { create_task: 1 } } },
    { input: 'ивановой', expect: {
      needsAnswer: false, counts: { create_task: 1 }, noOtherTypes: true,
      has: [{ type: 'create_task', title: 'саш|иванов', fields: { dueDate: TOMORROW } }],
    } },
  ]),
  multi('clarify-groceries-no-amount', 'clarify', [
    { input: 'потратил на продукты', expect: { needsAnswer: true, counts: { add_transaction: 0 } } },
    { input: 'триста восемьдесят', expect: {
      needsAnswer: false, counts: { add_transaction: 1 }, noOtherTypes: true,
      has: [{ type: 'add_transaction', fields: { kind: 'expense', amountMinor: 38000, categoryId: 'cat-groceries', date: TODAY } }],
    } },
  ]),
  multi('clarify-reminder-needs-time', 'clarify', [
    { input: 'напомни за полчаса до встречи с олегом завтра', expect: { needsAnswer: true, maxCounts: { create_task: 1 } } },
    { input: 'в одиннадцать утра', expect: {
      needsAnswer: false, counts: { create_task: 1 }, noOtherTypes: true,
      has: [{ type: 'create_task', title: 'олег|встреч', fields: { dueDate: TOMORROW, dueTime: '11:00', notifyMins: [30] } }],
    } },
  ]),
  multi('clarify-which-oleg-task', 'clarify', [
    { input: 'я отправил олегу', expect: { needsAnswer: true, counts: { update_task: 0 } } },
    { input: 'договор', expect: {
      needsAnswer: false, counts: { update_task: 1, create_task: 0 }, noOtherTypes: true,
      has: [{ type: 'update_task', fields: { taskId: 'tsk-oleg-contract', 'changes.status': 'done' } }],
      hasNot: [{ type: 'update_task', fields: { taskId: 'tsk-oleg-invoice' } }],
    } },
  ], { locale: 'ru', context: TWO_OLEG_TASKS }),

  // cancel
  multi('cancel-dont-save', 'cancel', [
    { input: 'завтра купить хлеба и молока и ещё потратил 300 на кофе', expect: {
      counts: { add_transaction: 1 }, minCounts: { create_task: 1 },
      has: [{ type: 'add_transaction', fields: { amountMinor: 30000, categoryId: 'cat-cafe' } }],
    } },
    { input: 'не сохраняй ничего', expect: { total: 0 } },
  ]),
  multi('cancel-after-generate', 'cancel', [
    { input: 'придумай план подготовки к полумарафону', expect: { minCounts: { create_task: 3 } } },
    { input: 'отмена убери всё', expect: { total: 0 } },
  ]),
  multi('cancel-after-edits', 'cancel', [
    { input: 'перенеси звонок маше на пятницу и отчёт я сдал', expect: {
      counts: { update_task: 2, create_task: 0 }, noOtherTypes: true,
      has: [
        { type: 'update_task', fields: { taskId: 'tsk-call-masha', 'changes.dueDate': FRIDAY } },
        { type: 'update_task', fields: { taskId: 'tsk-report', 'changes.status': 'done' } },
      ],
    } },
    { input: 'стоп не надо ничего сохранять', expect: { total: 0 } },
  ]),

  // correction
  multi('correction-amount-450-to-540', 'correction', [
    { input: 'потратил 450 на такси', expect: {
      counts: { add_transaction: 1 }, noOtherTypes: true,
      has: [{ type: 'add_transaction', fields: { amountMinor: 45000, categoryId: 'cat-transport' } }],
    } },
    { input: 'нет не 450 а 540', expect: {
      counts: { add_transaction: 1 }, noOtherTypes: true,
      has: [{ type: 'add_transaction', fields: { amountMinor: 54000, categoryId: 'cat-transport' } }],
      hasNot: [{ type: 'add_transaction', fields: { amountMinor: 45000 } }],
    } },
  ]),
  multi('correction-remove-second-item', 'correction', [
    { input: 'запиши купить батарейки забрать посылку и оплатить штраф', expect: {
      counts: { create_task: 3 }, total: 3,
      has: [{ type: 'create_task', title: 'батаре' }, { type: 'create_task', title: 'посылк' }, { type: 'create_task', title: 'штраф' }],
    } },
    { input: 'убери второй пункт', expect: {
      counts: { create_task: 2 }, total: 2,
      has: [{ type: 'create_task', title: 'батаре' }, { type: 'create_task', title: 'штраф' }],
      hasNot: [{ type: 'create_task', title: 'посылк' }],
    } },
  ]),
  multi('correction-move-to-thursday', 'correction', [
    { input: 'в пятницу в три встреча с олегом', expect: {
      counts: { create_task: 1 }, noOtherTypes: true,
      has: [{ type: 'create_task', title: 'олег|встреч', fields: { dueDate: FRIDAY, dueTime: '15:00' } }],
    } },
    { input: 'нет это на четверг', expect: {
      counts: { create_task: 1 }, noOtherTypes: true,
      has: [{ type: 'create_task', title: 'олег|встреч', fields: { dueDate: THURSDAY, dueTime: '15:00' } }],
    } },
  ]),
  multi('correction-add-items-keeps-earlier', 'correction', [
    { input: 'купить хлеб', expect: {
      total: 1, has: [{ type: 'create_task', title: 'хлеб' }],
    } },
    { input: 'и ещё молоко', expect: {
      total: 2, counts: { create_task: 2 },
      has: [{ type: 'create_task', title: 'хлеб' }, { type: 'create_task', title: 'молок' }],
    } },
    { input: 'а ну и яйца тоже', expect: {
      total: 3, counts: { create_task: 3 },
      has: [{ type: 'create_task', title: 'хлеб' }, { type: 'create_task', title: 'молок' }, { type: 'create_task', title: 'яйц' }],
    } },
  ]),
  multi('correction-category', 'correction', [
    { input: 'потратил шестьсот на продукты', expect: {
      counts: { add_transaction: 1 },
      has: [{ type: 'add_transaction', fields: { amountMinor: 60000, categoryId: 'cat-groceries' } }],
    } },
    { input: 'а нет это было в кафе', expect: {
      counts: { add_transaction: 1 }, noOtherTypes: true,
      has: [{ type: 'add_transaction', fields: { amountMinor: 60000, categoryId: 'cat-cafe' } }],
    } },
  ]),
  multi('correction-date-yesterday', 'correction', [
    { input: 'заплатил за такси пятьсот', expect: {
      counts: { add_transaction: 1 },
      has: [{ type: 'add_transaction', fields: { amountMinor: 50000, date: TODAY } }],
    } },
    { input: 'это было вчера', expect: {
      counts: { add_transaction: 1 }, noOtherTypes: true,
      has: [{ type: 'add_transaction', fields: { amountMinor: 50000, categoryId: 'cat-transport', date: YESTERDAY } }],
    } },
  ]),
  multi('correction-update-date', 'correction', [
    { input: 'отчёт перенеси на понедельник', expect: {
      counts: { update_task: 1, create_task: 0 },
      has: [{ type: 'update_task', fields: { taskId: 'tsk-report', 'changes.dueDate': NEXT_MONDAY } }],
    } },
    { input: 'ой нет на вторник', expect: {
      counts: { update_task: 1, create_task: 0 }, noOtherTypes: true,
      has: [{ type: 'update_task', fields: { taskId: 'tsk-report', 'changes.dueDate': NEXT_TUESDAY } }],
    } },
  ]),
  multi('correction-make-urgent', 'correction', [
    { input: 'завтра отправить договор олегу', expect: {
      counts: { create_task: 1 },
      has: [{ type: 'create_task', title: 'договор', fields: { dueDate: TOMORROW } }],
    } },
    { input: 'это срочно кстати', expect: {
      counts: { create_task: 1 }, noOtherTypes: true,
      has: [{ type: 'create_task', title: 'договор', fields: { dueDate: TOMORROW, priority: 'high' } }],
    } },
  ]),

  // question keeps the draft
  multi('question-keeps-draft', 'question', [
    { input: 'завтра купить хлеб', expect: {
      counts: { create_task: 1 }, has: [{ type: 'create_task', title: 'хлеб', fields: { dueDate: TOMORROW } }],
    } },
    { input: 'а что у меня в пятницу', expect: {
      total: 1, has: [{ type: 'create_task', title: 'хлеб', fields: { dueDate: TOMORROW } }], reply: 'отч[её]т',
    } },
  ]),

  // dates
  multi('dates-friday-then-next-friday', 'dates', [
    { input: 'в пятницу забрать машину из сервиса', expect: {
      counts: { create_task: 1 }, has: [{ type: 'create_task', title: 'машин|сервис', fields: { dueDate: FRIDAY } }],
    } },
    { input: 'а нет в следующую пятницу', expect: {
      counts: { create_task: 1 }, noOtherTypes: true,
      has: [{ type: 'create_task', title: 'машин|сервис', fields: { dueDate: NEXT_FRIDAY } }],
    } },
  ]),

  // money
  multi('money-two-accounts-named-later', 'money', [
    { input: 'потратил восемьсот на такси', expect: {
      counts: { add_transaction: 1 },
      has: [{ type: 'add_transaction', fields: { amountMinor: 80000, categoryId: 'cat-transport', accountId: null } }],
    } },
    { input: 'это с карты было', expect: {
      counts: { add_transaction: 1 }, noOtherTypes: true,
      has: [{ type: 'add_transaction', fields: { amountMinor: 80000, categoryId: 'cat-transport', accountId: 'acc-card' } }],
    } },
  ], { locale: 'ru', context: TWO_ACCOUNTS }),

  // generate
  multi('generate-move-then-add-step', 'generate', [
    { input: 'помоги спланировать переезд в новую квартиру', expect: {
      counts: { create_project: 1 }, minCounts: { create_task: 3 },
    } },
    { input: 'добавь ещё заказать грузчиков', expect: {
      counts: { create_project: 1 }, minCounts: { create_task: 3 },
      has: [{ type: 'create_task', title: 'грузчик' }],
    } },
  ]),

  // mixed
  multi('mixed-then-fix-amount', 'mixed', [
    { input: 'короче потратил 300 на кофе завтра надо забрать посылку и хочу каждый вечер читать', expect: {
      counts: { add_transaction: 1, create_routine: 1 }, minCounts: { create_task: 1 },
      has: [{ type: 'add_transaction', fields: { amountMinor: 30000, categoryId: 'cat-cafe' } }],
    } },
    { input: 'кофе было не триста а триста пятьдесят', expect: {
      counts: { add_transaction: 1, create_routine: 1 }, minCounts: { create_task: 1 }, noOtherTypes: true,
      has: [
        { type: 'add_transaction', fields: { amountMinor: 35000, categoryId: 'cat-cafe' } },
        { type: 'create_task', title: 'посылк', fields: { dueDate: TOMORROW } },
      ],
      hasNot: [{ type: 'add_transaction', fields: { amountMinor: 30000 } }],
    } },
  ]),

  // The user applied the draft and went on talking: nothing may come back into the draft.
  multi('mixed-applied-then-thanks', 'mixed', [
    { input: 'заметка пин от сейфа 4821 и потратил 450 на продукты', apply: true, expect: {
      counts: { create_note: 1, add_transaction: 1 }, noOtherTypes: true,
      has: [{ type: 'add_transaction', fields: { amountMinor: 45000 } }],
    } },
    { input: 'спасибо', expect: { total: 0 } },
  ]),
  multi('mixed-applied-then-one-more', 'mixed', [
    { input: 'потратил 450 на продукты', apply: true, expect: {
      counts: { add_transaction: 1 }, noOtherTypes: true,
      has: [{ type: 'add_transaction', fields: { amountMinor: 45000 } }],
    } },
    { input: 'ещё одну такую же трату', expect: {
      counts: { add_transaction: 1 }, noOtherTypes: true,
      has: [{ type: 'add_transaction', fields: { amountMinor: 45000 } }],
    } },
  ]),

  // edit_existing
  multi('edit-paint-then-master', 'edit_existing', [
    { input: 'краску купил', expect: {
      counts: { update_task: 1, create_task: 0 },
      has: [{ type: 'update_task', fields: { taskId: 'tsk-paint', 'changes.status': 'done' } }],
    } },
    { input: 'и мастера тоже вызвал', expect: {
      counts: { update_task: 2, create_task: 0 }, noOtherTypes: true,
      has: [
        { type: 'update_task', fields: { taskId: 'tsk-paint', 'changes.status': 'done' } },
        { type: 'update_task', fields: { taskId: 'tsk-master', 'changes.status': 'done' } },
      ],
    } },
  ]),

  // record
  multi('record-meeting-then-time-and-reminder', 'record', [
    { input: 'запиши встречу с олегом завтра', expect: {
      counts: { create_task: 1 }, has: [{ type: 'create_task', title: 'олег|встреч', fields: { dueDate: TOMORROW } }],
    } },
    { input: 'в три и напомни за полчаса', expect: {
      counts: { create_task: 1 }, noOtherTypes: true,
      has: [{ type: 'create_task', title: 'олег|встреч', fields: { dueDate: TOMORROW, dueTime: '15:00', notifyMins: [30] } }],
    } },
  ]),

  // routine
  multi('routine-then-reminder-time', 'routine', [
    { input: 'каждое утро пить витамины', expect: {
      counts: { create_routine: 1, create_task: 0 }, has: [{ type: 'create_routine', title: 'витамин' }],
    } },
    { input: 'и напоминай в восемь', expect: {
      counts: { create_routine: 1, create_task: 0 }, noOtherTypes: true,
      has: [{ type: 'create_routine', title: 'витамин', fields: { notifyTimes: ['08:00'] } }],
    } },
  ]),

  // people_notes
  multi('people-contact-then-relationship', 'people_notes', [
    { input: 'добавь контакт игорь', expect: { maxCounts: { create_contact: 1 } } },
    { input: 'он мой ментор', expect: {
      counts: { create_contact: 1 }, noOtherTypes: true,
      has: [{ type: 'create_contact', title: 'игор', fields: { relationship: 'mentor' } }],
    } },
  ]),

  // asr_noise
  multi('asr-mashi-move-then-priority', 'asr_noise', [
    { input: 'перенеси звонок маши на пятницу', expect: {
      counts: { update_task: 1, create_task: 0 },
      has: [{ type: 'update_task', fields: { taskId: 'tsk-call-masha', 'changes.dueDate': FRIDAY } }],
    } },
    { input: 'и сделай его важным', expect: {
      counts: { create_task: 0 }, minCounts: { update_task: 1 }, maxCounts: { update_task: 2 }, noOtherTypes: true,
      has: [
        { type: 'update_task', fields: { taskId: 'tsk-call-masha', 'changes.dueDate': FRIDAY } },
        { type: 'update_task', fields: { taskId: 'tsk-call-masha', 'changes.priority': 'high' } },
      ],
    } },
  ]),

  // english
  multi('english-lunch-then-thursday', 'english', [
    { input: 'lunch with Anna on wednesday next week at 1pm', expect: {
      counts: { create_task: 1 },
      has: [{ type: 'create_task', title: 'anna|lunch', fields: { dueDate: NEXT_WEDNESDAY, dueTime: '13:00' } }],
    } },
    { input: 'actually make it thursday', expect: {
      counts: { create_task: 1 }, noOtherTypes: true,
      has: [{ type: 'create_task', title: 'anna|lunch', fields: { dueDate: NEXT_THURSDAY, dueTime: '13:00' } }],
    } },
  ], { locale: 'en' }),
  multi('english-cancel-all', 'english', [
    { input: 'buy milk tomorrow and I spent 5 dollars on coffee', expect: {
      counts: { add_transaction: 1 }, minCounts: { create_task: 1 },
      has: [{ type: 'add_transaction', fields: { amountMinor: 500, categoryId: 'cat-cafe' } }],
    } },
    { input: 'never mind cancel all of it', expect: { total: 0 } },
  ], { locale: 'en' }),
]

export const CASES: EvalCase[] = [
  ...RECORD,
  ...DATES,
  ...MONEY,
  ...ROUTINE,
  ...PEOPLE_NOTES,
  ...MIXED,
  ...EDIT_EXISTING,
  ...GENERATE,
  ...CLARIFY,
  ...QUESTION,
  ...CANCEL,
  ...ASR_NOISE,
  ...ENGLISH,
  ...MULTI,
]
