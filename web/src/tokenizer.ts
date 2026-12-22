/** The model's tokenizer: one token per character, 65 characters in all. */

export interface Rejected {
  char: string;
  /** Position counted in characters, starting at 1. */
  position: number;
}

export type Encoded = { ok: true; ids: number[] } | { ok: false; message: string };

export class CharTokenizer {
  private readonly idOf: Map<string, number>;

  constructor(readonly chars: string[]) {
    this.idOf = new Map(chars.map((c, i) => [c, i]));
  }

  /**
   * Text to token ids. Nothing is ever dropped or replaced: if any character is
   * unknown, or the text is empty or too long, the result explains why instead.
   */
  encode(text: string, maxTokens: number): Encoded {
    const characters = Array.from(text); // whole characters, so emoji are not split in two
    const ids: number[] = [];
    const rejected: Rejected[] = [];
    characters.forEach((char, i) => {
      const id = this.idOf.get(char);
      if (id === undefined) rejected.push({ char, position: i + 1 });
      else ids.push(id);
    });
    if (rejected.length > 0) return { ok: false, message: explain(rejected) };
    if (ids.length === 0) return { ok: false, message: "Type at least one character." };
    if (ids.length > maxTokens) {
      return {
        ok: false,
        message: `This text has ${ids.length} characters. The model reads at most ${maxTokens}, so remove ${ids.length - maxTokens}.`,
      };
    }
    return { ok: true, ids };
  }
}

const NAMES: Record<string, string> = {
  "\t": "tab",
  "\r": "carriage return",
  "\u00a0": "non-breaking space",
  "\u200b": "zero-width space",
};

function hint(char: string): string {
  if (/[0-9]/.test(char)) return "The only digit it knows is 3, so write numbers as words.";
  if (/[\u2018\u2019]/.test(char)) return "Use the straight apostrophe ' instead.";
  if (/["\u201c\u201d]/.test(char)) return "It never saw double quotation marks.";
  if (/\p{L}/u.test(char)) return "It knows only the English letters A to Z, without accents.";
  return "";
}

export function explain(rejected: Rejected[]): string {
  const byChar = new Map<string, number[]>();
  for (const { char, position } of rejected) {
    byChar.set(char, [...(byChar.get(char) ?? []), position]);
  }
  const lines = [...byChar].map(([char, positions]) => {
    const code = "U+" + char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0");
    const name = NAMES[char] ?? `"${char}"`;
    const where = positions.slice(0, 5).join(", ") + (positions.length > 5 ? ", ..." : "");
    return `${name} (${code}) at position ${where}. ${hint(char)}`.trim();
  });
  return (
    "The model never saw these characters, so it cannot read this text:\n" +
    lines.join("\n") +
    "\nIt knows letters, space, new line, and ! $ & ' , - . 3 : ; ?"
  );
}
