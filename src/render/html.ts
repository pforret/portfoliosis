class Raw {
  readonly value: string;
  constructor(value: string) {
    this.value = value;
  }
  toString(): string {
    return this.value;
  }
}
export type Html = Raw;

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escape = (text: string): string => text.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);

/** Marks text as finished HTML. Only for our own output and the user's own Markdown. */
export const raw = (value: string): Html => new Raw(value);

function show(value: unknown): string {
  if (value === undefined || value === null || value === false || value === true) return '';
  if (value instanceof Raw) return value.value;
  if (Array.isArray(value)) return value.map(show).join('');
  return escape(String(value));
}

/** Template tag that escapes every inserted value, except the result of another html`` or raw(). */
export function html(strings: TemplateStringsArray, ...values: unknown[]): Html {
  return new Raw(strings.reduce((out, part, i) => out + show(values[i - 1]) + part));
}
