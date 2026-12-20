// Parte pura del inicio de sesión con OAuth del MCP (sin base de datos ni Next.js), para poder probarla.
// Sigue la autorización de MCP: OAuth 2.1 con PKCE (S256), registro dinámico de clientes (RFC 7591),
// metadatos del servidor (RFC 8414) y del recurso protegido (RFC 9728).
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const SCOPE = 'finanzas';
export const ACCESS_TOKEN_TTL_S = 60 * 60;
export const REFRESH_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000;
export const CODE_TTL_MS = 10 * 60 * 1000;
export const REFRESH_PREFIX = 'nfr_';
export const CLIENT_SECRET_PREFIX = 'nfs_';

// Solo Claude (web, escritorio y móvil) y los programas del propio ordenador (Claude Code y otros que
// abren el navegador y escuchan en localhost) pueden recibir el código. Así nadie puede registrar una
// aplicación propia con «Claude» de nombre y llevarse el acceso a tus finanzas.
const DEFAULT_REDIRECT_HOSTS = ['claude.ai', 'claude.com'];
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

export function allowedRedirectHosts(env = process.env) {
    const extra = String(env.MCP_OAUTH_REDIRECT_HOSTS || '').split(',').map(host => host.trim().toLowerCase()).filter(Boolean);
    return [...new Set([...DEFAULT_REDIRECT_HOSTS, ...extra])];
}

// Dirección pública de la app, sin barra final (NEXTAUTH_URL detrás de Traefik).
export function baseUrl(request, env = process.env) {
    return (env.NEXTAUTH_URL || new URL(request.url).origin).replace(/\/+$/, '');
}

export const resourceUrl = base => `${base}/api/mcp`;
export const protectedResourceMetadataUrl = base => `${base}/.well-known/oauth-protected-resource/api/mcp`;

export function protectedResourceMetadata(base) {
    return {
        resource: resourceUrl(base),
        authorization_servers: [base],
        scopes_supported: [SCOPE],
        bearer_methods_supported: ['header'],
        resource_name: 'NextFinance',
    };
}

export function authorizationServerMetadata(base) {
    return {
        issuer: base,
        authorization_endpoint: `${base}/oauth/authorize`,
        token_endpoint: `${base}/api/oauth/token`,
        registration_endpoint: `${base}/api/oauth/register`,
        scopes_supported: [SCOPE],
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    };
}

// Comprueba una dirección de vuelta al registrar un cliente: https a un host permitido, o http/https a
// localhost (cualquier puerto). Sin fragmento ni credenciales.
export function isAllowedRedirectUri(value, env = process.env) {
    if (typeof value !== 'string' || value.length > 500) return false;
    let url;
    try {
        url = new URL(value);
    } catch {
        return false;
    }
    if (url.hash || url.username || url.password) return false;
    const host = url.hostname.toLowerCase();
    if (LOOPBACK_HOSTS.includes(host)) return url.protocol === 'http:' || url.protocol === 'https:';
    return url.protocol === 'https:' && !url.port && allowedRedirectHosts(env).includes(host);
}

// Valida el cuerpo del registro dinámico. Devuelve { client } o { error, description }.
export function validateRegistration(body, env = process.env) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return invalidMetadata('El cuerpo debe ser un objeto JSON');
    const uris = body.redirect_uris;
    if (!Array.isArray(uris) || !uris.length || uris.length > 10) return { error: 'invalid_redirect_uri', description: 'Indica de 1 a 10 redirect_uris' };
    const bad = uris.find(uri => !isAllowedRedirectUri(uri, env));
    if (bad !== undefined) return { error: 'invalid_redirect_uri', description: `Dirección de vuelta no permitida: ${String(bad).slice(0, 100)}` };

    const method = body.token_endpoint_auth_method ?? 'none';
    if (!['none', 'client_secret_post', 'client_secret_basic'].includes(method)) return invalidMetadata('token_endpoint_auth_method no admitido');
    const grants = body.grant_types ?? ['authorization_code'];
    if (!Array.isArray(grants) || !grants.includes('authorization_code') || grants.some(g => !['authorization_code', 'refresh_token'].includes(g))) {
        return invalidMetadata('grant_types admitidos: authorization_code y refresh_token');
    }
    const responses = body.response_types ?? ['code'];
    if (!Array.isArray(responses) || responses.some(r => r !== 'code')) return invalidMetadata('response_types admitido: code');

    const rawName = typeof body.client_name === 'string' ? body.client_name.replace(/[\u0000-\u001f\u007f]/g, '').trim().replace(/\s+/g, ' ') : '';
    const name = (rawName || 'Aplicación sin nombre').slice(0, 100);
    return { client: { name, redirect_uris: [...new Set(uris)], token_endpoint_auth_method: method, grant_types: [...new Set(grants)] } };
}

function invalidMetadata(description) {
    return { error: 'invalid_client_metadata', description };
}

// Una dirección de vuelta pedida al autorizar tiene que ser exactamente una de las registradas, salvo el
// puerto en localhost (RFC 8252: los programas del ordenador escuchan en un puerto que cambia).
export function matchesRegisteredRedirect(requested, registered) {
    if (typeof requested !== 'string' || !Array.isArray(registered)) return false;
    if (registered.includes(requested)) return true;
    let url;
    try {
        url = new URL(requested);
    } catch {
        return false;
    }
    if (!LOOPBACK_HOSTS.includes(url.hostname.toLowerCase())) return false;
    return registered.some(uri => {
        try {
            const reg = new URL(uri);
            return LOOPBACK_HOSTS.includes(reg.hostname.toLowerCase()) && reg.protocol === url.protocol && reg.hostname === url.hostname
                && reg.pathname === url.pathname && reg.search === url.search;
        } catch {
            return false;
        }
    });
}

// Comprueba los parámetros de una petición de autorización (después de validar cliente y redirect_uri).
// Devuelve null si son correctos o { error, description } para devolver a la aplicación.
export function validateAuthorizationParams(params, base) {
    if (params.response_type !== 'code') return { error: 'unsupported_response_type', description: 'Solo se admite response_type=code' };
    if (!params.code_challenge || !/^[A-Za-z0-9_-]{43,128}$/.test(params.code_challenge)) return { error: 'invalid_request', description: 'Falta code_challenge (PKCE)' };
    if (params.code_challenge_method !== 'S256') return { error: 'invalid_request', description: 'code_challenge_method debe ser S256' };
    if (params.resource && !sameResource(params.resource, base)) return { error: 'invalid_target', description: 'Recurso desconocido' };
    if (params.scope && params.scope.split(' ').some(scope => scope && scope !== SCOPE)) return { error: 'invalid_scope', description: `Solo existe el permiso ${SCOPE}` };
    if (params.state && params.state.length > 1000) return { error: 'invalid_request', description: 'state demasiado largo' };
    return null;
}

// El recurso puede venir con o sin barra final.
export function sameResource(value, base) {
    return typeof value === 'string' && value.replace(/\/+$/, '') === resourceUrl(base);
}

export function pkceChallenge(verifier) {
    return createHash('sha256').update(verifier, 'utf8').digest('base64url');
}

export function verifyPkce(verifier, challenge) {
    if (typeof verifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
    return safeEqual(pkceChallenge(verifier), challenge);
}

export function safeEqual(a, b) {
    const x = Buffer.from(String(a));
    const y = Buffer.from(String(b));
    return x.length === y.length && timingSafeEqual(x, y);
}

// Dirección de vuelta con el resultado, conservando su propia consulta.
export function redirectWith(redirectUri, params) {
    const url = new URL(redirectUri);
    for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, value);
    }
    return url.toString();
}

// Credenciales del cliente en el endpoint de token: cabecera Basic o client_id/client_secret en el cuerpo.
export function clientCredentials(headers, form) {
    const header = headers.get('authorization') || '';
    const match = header.match(/^Basic\s+([A-Za-z0-9+/=]+)$/i);
    if (match) {
        const decoded = Buffer.from(match[1], 'base64').toString('utf8');
        const at = decoded.indexOf(':');
        if (at < 0) return null;
        const decode = value => {
            try {
                return decodeURIComponent(value.replace(/\+/g, ' '));
            } catch {
                return value;
            }
        };
        return { clientId: decode(decoded.slice(0, at)), clientSecret: decode(decoded.slice(at + 1)), method: 'client_secret_basic' };
    }
    const clientId = form.get('client_id');
    if (!clientId) return null;
    const clientSecret = form.get('client_secret');
    return { clientId, clientSecret: clientSecret || null, method: clientSecret ? 'client_secret_post' : 'none' };
}

// Nombre del acceso en Mi Perfil: el de la aplicación y adónde vuelve («Claude (claude.ai)»).
export function accessName(clientName, redirectUri) {
    let host = '';
    try {
        host = new URL(redirectUri).hostname;
    } catch {
        // Sin host.
    }
    const name = host && !clientName.toLowerCase().includes(host) ? `${clientName} (${host})` : clientName;
    return name.slice(0, 80);
}

// Firma de la pantalla de permiso: liga la respuesta al usuario y a esta petición concreta, para que
// otra web no pueda enviar «Permitir» en su nombre aunque el navegador mande la cookie de sesión.
export function consentToken(userId, params, secret) {
    const data = [userId, params.client_id, params.redirect_uri, params.code_challenge, params.state ?? ''].join('\n');
    return createHmac('sha256', `${secret}:mcp-oauth-consent`).update(data, 'utf8').digest('base64url');
}

export function verifyConsentToken(token, userId, params, secret) {
    return typeof token === 'string' && Boolean(secret) && safeEqual(token, consentToken(userId, params, secret));
}
