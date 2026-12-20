// Inicio de sesión con OAuth del MCP: clientes, códigos de autorización y tokens en la base de datos.
// Solo se guardan hashes. Cada conexión es un acceso en mcp_tokens (se ve y se revoca en Mi Perfil).
import { randomBytes } from 'node:crypto';
import prisma from '../db.js';
import { displayPrefix, generateToken, hashToken } from './tokens.js';
import {
    ACCESS_TOKEN_TTL_S, CLIENT_SECRET_PREFIX, CODE_TTL_MS, REFRESH_PREFIX, REFRESH_TOKEN_TTL_MS, SCOPE,
    accessName, matchesRegisteredRedirect, safeEqual, validateAuthorizationParams, verifyPkce,
} from './oauth.js';

const random = bytes => randomBytes(bytes).toString('base64url');

export async function registerClient({ name, redirect_uris, token_endpoint_auth_method, grant_types }) {
    const clientId = `nfc_${random(16)}`;
    const secret = token_endpoint_auth_method === 'none' ? null : `${CLIENT_SECRET_PREFIX}${random(32)}`;
    const record = await prisma.oAuthClient.create({
        data: { client_id: clientId, secret_hash: secret ? hashToken(secret) : null, name, redirect_uris },
    });
    return {
        client_id: clientId,
        client_id_issued_at: Math.floor(record.created_at.getTime() / 1000),
        ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
        client_name: name,
        redirect_uris,
        grant_types,
        response_types: ['code'],
        token_endpoint_auth_method,
        scope: SCOPE,
    };
}

export function findClient(clientId) {
    if (typeof clientId !== 'string' || clientId.length > 64) return null;
    return prisma.oAuthClient.findUnique({ where: { client_id: clientId } });
}

// Un cliente con secreto tiene que presentarlo; uno público (sin secreto) no puede presentar ninguno.
export function clientAuthenticated(client, credentials) {
    if (!client || !credentials || credentials.clientId !== client.client_id) return false;
    if (!client.secret_hash) return !credentials.clientSecret;
    return Boolean(credentials.clientSecret) && safeEqual(hashToken(credentials.clientSecret), client.secret_hash);
}

export async function createAuthorizationCode({ clientId, userId, redirectUri, codeChallenge }) {
    const now = new Date();
    await prisma.oAuthCode.deleteMany({ where: { expires_at: { lt: now } } });
    const code = random(32);
    await prisma.oAuthCode.create({
        data: {
            code_hash: hashToken(code), client_id: clientId, user_id: userId, redirect_uri: redirectUri,
            code_challenge: codeChallenge, expires_at: new Date(now.getTime() + CODE_TTL_MS),
        },
    });
    return code;
}

function newTokens(now = Date.now()) {
    const accessToken = generateToken();
    const refreshToken = `${REFRESH_PREFIX}${random(32)}`;
    return {
        accessToken,
        refreshToken,
        data: {
            token_hash: hashToken(accessToken),
            token_prefix: displayPrefix(accessToken),
            expires_at: new Date(now + ACCESS_TOKEN_TTL_S * 1000),
            refresh_hash: hashToken(refreshToken),
            refresh_expires_at: new Date(now + REFRESH_TOKEN_TTL_MS),
        },
    };
}

const tokenResponse = ({ accessToken, refreshToken }) => ({
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: ACCESS_TOKEN_TTL_S,
    refresh_token: refreshToken,
    scope: SCOPE,
});

const invalidGrant = description => ({ error: 'invalid_grant', description });

// Canjea un código por tokens. El código se borra al leerlo: solo vale una vez.
export async function exchangeCode({ client, code, redirectUri, codeVerifier }) {
    if (typeof code !== 'string' || !code) return invalidGrant('Falta el código');
    const record = await prisma.oAuthCode.findUnique({ where: { code_hash: hashToken(code) } });
    if (!record) return invalidGrant('Código desconocido o ya usado');
    const { count } = await prisma.oAuthCode.deleteMany({ where: { id: record.id } });
    if (!count) return invalidGrant('Código ya usado');
    if (record.expires_at.getTime() <= Date.now()) return invalidGrant('El código ha caducado');
    if (record.client_id !== client.client_id) return invalidGrant('El código es de otra aplicación');
    if (record.redirect_uri !== redirectUri) return invalidGrant('redirect_uri no coincide');
    if (!verifyPkce(codeVerifier, record.code_challenge)) return invalidGrant('code_verifier incorrecto');

    const tokens = newTokens();
    const name = accessName(client.name, record.redirect_uri);
    await prisma.$transaction([
        // Una nueva conexión de la misma aplicación sustituye a la anterior.
        prisma.mcpToken.updateMany({ where: { user_id: record.user_id, client_id: client.client_id, revoked_at: null }, data: { revoked_at: new Date() } }),
        prisma.mcpToken.create({ data: { user_id: record.user_id, name, client_id: client.client_id, ...tokens.data } }),
    ]);
    return { tokens: tokenResponse(tokens) };
}

// Renueva: el refresh token usado deja de valer y se entrega otro junto con el nuevo token de acceso.
export async function refreshTokens({ client, refreshToken }) {
    if (typeof refreshToken !== 'string' || !refreshToken.startsWith(REFRESH_PREFIX) || refreshToken.length > 200) return invalidGrant('refresh_token inválido');
    const oldHash = hashToken(refreshToken);
    const record = await prisma.mcpToken.findUnique({ where: { refresh_hash: oldHash } });
    if (!record || record.revoked_at || record.client_id !== client.client_id) return invalidGrant('refresh_token inválido o revocado');
    if (!record.refresh_expires_at || record.refresh_expires_at.getTime() <= Date.now()) return invalidGrant('refresh_token caducado: vuelve a conectar');
    const tokens = newTokens();
    const { count } = await prisma.mcpToken.updateMany({ where: { id: record.id, refresh_hash: oldHash, revoked_at: null }, data: tokens.data });
    if (!count) return invalidGrant('refresh_token ya usado');
    return { tokens: tokenResponse(tokens) };
}

// Comprueba una petición de autorización (la pantalla de permiso y su respuesta usan la misma).
// Devuelve { client, params } si es correcta. Si el cliente o la dirección de vuelta no valen, { fatal }:
// no se puede volver a la aplicación y se enseña el error. Si falla otra cosa, { client, params, error }
// para devolverlo a la aplicación.
export async function checkAuthorizationRequest(raw, base) {
    const pick = key => (typeof raw[key] === 'string' ? raw[key] : undefined);
    const params = {
        client_id: pick('client_id'), redirect_uri: pick('redirect_uri'), response_type: pick('response_type'),
        code_challenge: pick('code_challenge'), code_challenge_method: pick('code_challenge_method'),
        state: pick('state'), scope: pick('scope'), resource: pick('resource'),
    };
    const client = await findClient(params.client_id);
    if (!client) return { fatal: 'La aplicación que pide acceso no está registrada. Vuelve a ella y conecta de nuevo.' };
    if (!matchesRegisteredRedirect(params.redirect_uri, client.redirect_uris)) return { fatal: 'La dirección de vuelta no coincide con la que registró la aplicación.' };
    const error = validateAuthorizationParams(params, base);
    return error ? { client, params, error } : { client, params };
}
