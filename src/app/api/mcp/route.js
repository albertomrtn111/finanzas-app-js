import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { authenticateMcpRequest, createFinanceServer } from '@/lib/mcp/server';
import { baseUrl, protectedResourceMetadataUrl } from '@/lib/mcp/oauth';

export const runtime = 'nodejs';

// El 401 dice dónde están los metadatos de OAuth: así Claude en la web y el móvil sabe dónde iniciar sesión.
// Con un token caducado o revocado lleva error="invalid_token" para que la aplicación lo renueve.
function unauthorized(request) {
    const metadata = protectedResourceMetadataUrl(baseUrl(request));
    const invalid = request.headers.get('authorization') ? ', error="invalid_token"' : '';
    return Response.json(
        { jsonrpc: '2.0', error: { code: -32001, message: 'No autorizado: falta un token de acceso válido' }, id: null },
        { status: 401, headers: { 'WWW-Authenticate': `Bearer realm="nextfinance", resource_metadata="${metadata}"${invalid}`, 'Cache-Control': 'no-store' } },
    );
}

// Servidor MCP sin sesión: cada petición crea su servidor, ligado al usuario del token.
async function handle(request) {
    const user = await authenticateMcpRequest(request);
    if (!user) return unauthorized(request);
    const server = createFinanceServer(user);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    try {
        const response = await transport.handleRequest(request);
        response.headers.set('Cache-Control', 'no-store');
        return response;
    } finally {
        await transport.close().catch(() => {});
        await server.close().catch(() => {});
    }
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
