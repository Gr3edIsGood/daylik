/**
 * Terms, privacy and refunds are drafts until a lawyer approves them. While this
 * is false nothing public links to them, the sitemap skips them, and they ask
 * not to be indexed. Once the texts are approved, set it to true: that alone
 * brings back the links, sitemap entries and canonical URLs and removes the
 * draft notice. Do it before turning PLUS_ENABLED on: payments need the terms.
 */
export const LEGAL_PUBLISHED: boolean = false

export const LEGAL_ROUTES = ['/terms', '/privacy', '/refunds'] as const
