// Respuestas HTTP comunes del inicio de sesión con OAuth del MCP.
// Los metadatos, el registro y el token no usan cookies: se pueden llamar desde cualquier origen.
export const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, MCP-Protocol-Version',
    'Access-Control-Max-Age': '86400',
};

export function oauthJson(body, status = 200, extraHeaders = {}) {
    return Response.json(body, { status, headers: { ...CORS, 'Cache-Control': 'no-store', Pragma: 'no-cache', ...extraHeaders } });
}

export function oauthError(error, description, status = 400, extraHeaders = {}) {
    return oauthJson({ error, ...(description ? { error_description: description } : {}) }, status, extraHeaders);
}

export function preflight() {
    return new Response(null, { status: 204, headers: CORS });
}
