/** The name to use in a greeting, without a title such as "Dr." */
export const firstName = (name: string) => name.trim().replace(/^(?:dr|mr|mrs|ms|prof)\.?\s+/i, "").split(/\s+/)[0] ?? "";
