import type { Project } from '~/types'

/** The inbox is stored under a fixed English name; the UI shows it translated. */
export function isInbox(project: Pick<Project, 'id'>) {
  return project.id.startsWith('inbox')
}

export function useProjectLabel() {
  const { t } = useI18n()
  return (project: Pick<Project, 'id' | 'name'>) => (isInbox(project) ? t('projects.inbox') : project.name)
}
