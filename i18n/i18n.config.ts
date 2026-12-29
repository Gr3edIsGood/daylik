/** Russian plural forms: "один | два–четыре | пять и больше". */
function russianPlural(choice: number, choicesLength: number) {
  if (choicesLength !== 3) return choice === 1 ? 0 : choicesLength - 1
  const teen = choice % 100 > 10 && choice % 100 < 20
  const last = choice % 10
  if (!teen && last === 1) return 0
  if (!teen && last >= 2 && last <= 4) return 1
  return 2
}

export default defineI18nConfig(() => ({
  pluralRules: { ru: russianPlural },
}))
