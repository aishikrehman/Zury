// Loose shapes for what is kept as free-form objects (settings rows with JSON text,
// event rows with per-wiki overrides, parsed type configs). The rules read them as they are; stricter types come as each part is rewritten.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Loose = Record<string, any>;
