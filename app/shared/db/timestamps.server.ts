// pg and PGlite hand `timestamptz` back as a Date; the row types promise ISO
// strings, so the mappers convert. A value that does not parse throws, a
// defect: the converted columns are NOT NULL or checked for null first, and a
// bad row is a bug.
export const toIso = (v: Date | string): string => new Date(v).toISOString()
