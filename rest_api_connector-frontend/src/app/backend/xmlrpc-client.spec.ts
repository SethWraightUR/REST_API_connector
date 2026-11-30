import { escapeXmlText, parseXmlRpcString, RestXmlRpcClient, serializeXmlRpcCall } from './xmlrpc-client';

describe('XML-RPC client', () => {
  it('reads a string result and an empty string', () => {
    expect(parseXmlRpcString(methodResponse('abc'))).toBe('abc');
    expect(parseXmlRpcString(methodResponse(''))).toBe('');
    expect(parseXmlRpcString('<methodResponse><params><param><value><string/></value></param></params></methodResponse>')).toBe('');
  });

  it('decodes escaped characters and rejects faults', () => {
    expect(parseXmlRpcString(methodResponse('a&b<c>'))).toBe('a&b<c>');
    const fault = `<?xml version="1.0"?><methodResponse><fault><value><struct><member><name>faultString</name><value><string>Invalid connections JSON</string></value></member></struct></value></fault></methodResponse>`;
    expect(() => parseXmlRpcString(fault)).toThrowError(/Invalid connections JSON/);
  });

  it('sends string parameters with XML markup escaped', async () => {
    const secret = 'a&b<c>';
    let sent = '';
    spyOn(window, 'fetch').and.callFake(async (_url: RequestInfo | URL, init?: RequestInit) => {
      sent = String(init?.body ?? '');
      return new Response(methodResponse('ok'), { status: 200 });
    });

    const client = new RestXmlRpcClient('http://servicegateway/example/xmlrpc/');
    await expectAsync(client.call('register_connections', secret)).toBeResolvedTo('ok');

    expect(sent).toContain('<methodName>register_connections</methodName>');
    expect(sent).toContain(`<string>${escapeXmlText(secret)}</string>`);
    expect(sent).not.toContain('<string>a&b<c></string>');
    expect(serializeXmlRpcCall('connections_fingerprint', [])).not.toContain('<params>');
  });

  it('rejects a non-success HTTP status', async () => {
    spyOn(window, 'fetch').and.resolveTo(new Response('nope', { status: 500, statusText: 'nope' }));
    const client = new RestXmlRpcClient('http://servicegateway/example/xmlrpc/');
    await expectAsync(client.call('connections_fingerprint')).toBeRejectedWithError(/returned 500/);
  });
});

function methodResponse(value: string): string {
  return `<?xml version="1.0"?><methodResponse><params><param><value><string>${escapeXmlText(value)}</string></value></param></params></methodResponse>`;
}
