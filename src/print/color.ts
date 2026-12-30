export const spaces = { RGB: 3, Gray: 1 } as const;
export type Space = keyof typeof spaces;
