/**
 * Escape a value so it can be placed inside a URScript double-quoted string.
 * Used only for a custom method, path, or body. Credentials are never passed through here.
 *
 * URScript strings support `\\`, `\"`, `\n`, and `\t`. Carriage return is escaped as well
 * so a custom body cannot break the generated statement across lines.
 */
export function escapeUrScriptString(value: string): string {
  return value.replace(/[\\"\n\r\t]/g, (char) => {
    switch (char) {
      case '\\':
        return '\\\\';
      case '"':
        return '\\"';
      case '\n':
        return '\\n';
      case '\r':
        return '\\r';
      case '\t':
        return '\\t';
      default:
        return char;
    }
  });
}

/** A complete URScript string literal, including the surrounding quotes. */
export function quoteUrScriptString(value: string): string {
  return `"${escapeUrScriptString(value)}"`;
}
