import { baseUrl, clientCredentials, sameResource } from '@/lib/mcp/oauth';
import { oauthError, oauthJson, preflight } from '@/lib/mcp/oauthHttp';
import { clientAuthenticated, exchangeCode, findClient, refreshTokens } from '@/lib/mcp/oauthStore';
import { LIMITS, clientIp, hit } from '@/lib/rateLimit';

export const runtime = 'nodejs';

// Endpoint de token: canjea el código de autorización (con PKCE) o renueva con el refresh token.
export async function POST(request) {
    if (!hit(`oauth-token:${clientIp(request.headers)}`, LIMITS.oauthToken).allowed) return oauthError('slow_down', 'Demasiadas peticiones', 429);
    if (!(request.headers.get('content-type') || '').includes('application/x-www-form-urlencoded')) {
        return oauthError('invalid_request', 'El cuerpo debe ser application/x-www-form-urlencoded');
    }
    const form = new URLSearchParams(await request.text());
    const credentials = clientCredentials(request.headers, form);
    const client = credentials ? await findClient(credentials.clientId) : null;
    if (!clientAuthenticated(client, credentials)) {
        return oauthError('invalid_client', 'Aplicación desconocida o credenciales incorrectas', 401, { 'WWW-Authenticate': 'Basic realm="nextfinance"' });
    }
    const resource = form.get('resource');
    if (resource && !sameResource(resource, baseUrl(request))) return oauthError('invalid_target', 'Recurso desconocido');

    const grantType = form.get('grant_type');
    let result;
    if (grantType === 'authorization_code') {
        result = await exchangeCode({ client, code: form.get('code'), redirectUri: form.get('redirect_uri'), codeVerifier: form.get('code_verifier') });
    } else if (grantType === 'refresh_token') {
        result = await refreshTokens({ client, refreshToken: form.get('refresh_token') });
    } else {
        return oauthError('unsupported_grant_type', 'grant_type admitidos: authorization_code y refresh_token');
    }
    if (result.error) return oauthError(result.error, result.description);
    return oauthJson(result.tokens);
}

export const OPTIONS = preflight;
