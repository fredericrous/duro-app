/** The shape of i18next's `t` that components and helpers take as a prop. */
export type TranslateFn = (key: string, opts?: Record<string, unknown>) => string
