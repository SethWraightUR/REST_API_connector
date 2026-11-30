/** String-only XML-RPC client used by the application presenter and the behavior worker. */

export interface XmlRpcCaller {
  call(method: string, ...params: string[]): Promise<string>;
}

/**
 * Browser URL for the backend ingress.
 * `getContainerContributionURL` returns a host and path with no protocol.
 */
export function browserXmlRpcUrl(containerPath: string): string {
  const withoutProtocol = containerPath.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/+$/, '');
  const protocol = typeof location !== 'undefined' && location.protocol ? location.protocol : 'http:';
  return `${protocol}//${withoutProtocol}/`;
}

export function escapeXmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function decodeXmlText(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (entity, body: string) => {
    if (body[0] !== '#') {
      return NAMED_ENTITIES[body] ?? entity;
    }
    const code = body[1] === 'x' || body[1] === 'X' ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
    if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) {
      return entity;
    }
    return String.fromCodePoint(code);
  });
}

export function serializeXmlRpcCall(method: string, params: readonly string[]): string {
  const encoded = params
    .map((param) => `<param><value><string>${escapeXmlText(param)}</string></value></param>`)
    .join('');
  const paramsElement = params.length > 0 ? `<params>${encoded}</params>` : '';
  return `<?xml version="1.0"?><methodCall><methodName>${method}</methodName>${paramsElement}</methodCall>`;
}

/** Read the string result of a methodResponse. A fault rejects instead of returning the fault text as data. */
export function parseXmlRpcString(xml: string): string {
  if (/<fault[\s>]/.test(xml)) {
    throw new Error(decodeXmlText(firstTagText(xml, 'string') ?? 'XML-RPC fault'));
  }
  const tagged = firstTagText(xml, 'string');
  if (tagged !== undefined) {
    return decodeXmlText(tagged);
  }
  const bare = xml.match(/<value(?:\s[^>]*)?>([^<]*)<\/value>/);
  if (bare) {
    return decodeXmlText(bare[1]);
  }
  if (/<value\s*\/>/.test(xml)) {
    return '';
  }
  throw new Error('XML-RPC response did not contain a string');
}

export class RestXmlRpcClient implements XmlRpcCaller {
  constructor(private readonly url: string) {}

  async call(method: string, ...params: string[]): Promise<string> {
    const body = serializeXmlRpcCall(method, params);
    let response: Response;
    try {
      response = await fetch(this.url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/xml' },
        body,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'failed';
      throw new Error(`XML-RPC ${method} failed: ${message}`);
    }
    if (!response.ok) {
      throw new Error(`XML-RPC ${method} returned ${response.status}`);
    }
    return parseXmlRpcString(await response.text());
  }
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function firstTagText(xml: string, tag: string): string | undefined {
  const match = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`));
  if (match) {
    return match[1];
  }
  if (new RegExp(`<${tag}\\s*/>`).test(xml)) {
    return '';
  }
  return undefined;
}
