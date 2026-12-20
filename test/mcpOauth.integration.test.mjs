// Inicio de sesión con OAuth del MCP (Claude en la web y el móvil) de extremo a extremo, contra la app en
// marcha: registro de la aplicación, pantalla de permiso, código con PKCE, tokens, renovación y revocación.
// Necesita AUTH_TEST_URL y una base de datos de pruebas: crea usuarios.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { client as httpClient } from './helpers/httpClient.mjs';

const base = process.env.AUTH_TEST_URL;
const skip = !base;
const run = randomUUID().slice(0, 8);
const ip = n => `10.${(run.charCodeAt(2) % 200) + 1}.${run.charCodeAt(3) % 200}.${n}`;
const redirectUri = 'http://localhost:43210/callback';

const pkce = () => {
    const verifier = randomBytes(32).toString('base64url');
    return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};

const form = (path, body, headers = {}) => fetch(`${base}${path}`, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-real-ip': ip(9), ...headers },
    body: new URLSearchParams(body),
});

async function mcpTools(token) {
    const mcp = new Client({ name: 'pruebas-oauth', version: '1.0.0' });
    await mcp.connect(new StreamableHTTPClientTransport(new URL(`${base}/api/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    try {
        return (await mcp.listTools()).tools.map(tool => tool.name);
    } finally {
        await mcp.close();
    }
}

test('MCP: inicio de sesión con OAuth', { skip }, async t => {
    await t.test('el MCP sin token dice dónde iniciar sesión', async () => {
        const res = await fetch(`${base}/api/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
        assert.equal(res.status, 401);
        assert.match(res.headers.get('www-authenticate'), new RegExp(`resource_metadata="${base}/\\.well-known/oauth-protected-resource/api/mcp"`));
        const expired = await fetch(`${base}/api/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer nf_caducado' }, body: '{}' });
        assert.match(expired.headers.get('www-authenticate'), /error="invalid_token"/);
    });

    await t.test('publica los metadatos', async () => {
        for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/api/mcp']) {
            const res = await fetch(`${base}${path}`, { redirect: 'manual' });
            assert.equal(res.status, 200, path);
            const data = await res.json();
            assert.equal(data.resource, `${base}/api/mcp`);
            assert.deepEqual(data.authorization_servers, [base]);
        }
        const server = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
        assert.equal(server.issuer, base);
        assert.equal(server.registration_endpoint, `${base}/api/oauth/register`);
    });

    const register = async body => fetch(`${base}/api/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': ip(8) }, body: JSON.stringify(body) });

    await t.test('rechaza registrar direcciones de vuelta que no son de Claude ni de localhost', async () => {
        const res = await register({ client_name: 'Claude', redirect_uris: ['https://evil.example.com/cb'] });
        assert.equal(res.status, 400);
        assert.equal((await res.json()).error, 'invalid_redirect_uri');
    });

    const registered = await register({ client_name: 'Claude pruebas', redirect_uris: [redirectUri], grant_types: ['authorization_code', 'refresh_token'], token_endpoint_auth_method: 'none' });
    assert.equal(registered.status, 201);
    const { client_id: clientId, client_secret: secret } = await registered.json();
    assert.match(clientId, /^nfc_/);
    assert.equal(secret, undefined);

    const email = `oauth-${run}@nextfinance.test`;
    const browser = httpClient(base, ip(1));
    assert.equal((await browser.json('/api/auth/register', 'POST', { email, password: 'clave-oauth-1', name: 'OAuth', accountMode: 'PERSONAL' })).status, 201);

    const authorizeQuery = (challenge, extra = {}) => new URLSearchParams({
        response_type: 'code', client_id: clientId, redirect_uri: redirectUri, code_challenge: challenge,
        code_challenge_method: 'S256', state: `estado-${run}`, scope: 'finanzas', resource: `${base}/api/mcp`, ...extra,
    }).toString();

    // Abre la pantalla de permiso y devuelve los campos del formulario.
    async function consentForm(challenge) {
        const res = await browser.request(`/oauth/authorize?${authorizeQuery(challenge)}`);
        assert.equal(res.status, 200);
        const html = await res.text();
        assert.match(html, /Claude pruebas/);
        const fields = Object.fromEntries([...html.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map(m => [m[1], m[2].replace(/&amp;/g, '&')]));
        assert.ok(fields.consent);
        return fields;
    }
    const decide = (fields, decision, headers = {}) => browser.request('/api/oauth/authorize', {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams({ ...fields, decision }),
    });

    await t.test('sin sesión, la pantalla de permiso manda a iniciar sesión y vuelve a ella', async () => {
        const res = await fetch(`${base}/oauth/authorize?${authorizeQuery(pkce().challenge)}`, { redirect: 'manual' });
        assert.ok([303, 307, 308].includes(res.status), String(res.status));
        const location = new URL(res.headers.get('location'), base);
        assert.equal(location.pathname, '/login');
        assert.match(location.searchParams.get('callbackUrl'), /^\/oauth\/authorize\?/);
    });

    await t.test('una aplicación desconocida no ve la pantalla de permiso', async () => {
        assert.equal(await browser.login(email, 'clave-oauth-1'), null);
        const res = await browser.request(`/oauth/authorize?${authorizeQuery(pkce().challenge, { client_id: 'nfc_no_existe' })}`);
        assert.match(await res.text(), /no está registrada/);
    });

    let tokens;
    await t.test('permitir devuelve un código que se canjea una sola vez y con el verificador correcto', async () => {
        const { verifier, challenge } = pkce();
        const fields = await consentForm(challenge);

        assert.equal((await decide({ ...fields, consent: 'falsa' }, 'allow')).status, 403);
        assert.equal((await decide(fields, 'allow', { origin: 'https://evil.example.com' })).status, 403);

        const res = await decide(fields, 'allow');
        assert.equal(res.status, 303);
        const back = new URL(res.headers.get('location'));
        assert.equal(`${back.origin}${back.pathname}`, redirectUri);
        assert.equal(back.searchParams.get('state'), `estado-${run}`);
        assert.equal(back.searchParams.get('iss'), base);
        const code = back.searchParams.get('code');
        assert.ok(code);

        const exchange = extra => form('/api/oauth/token', { grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier, ...extra });
        const wrong = await exchange({ code_verifier: pkce().verifier });
        assert.equal(wrong.status, 400);
        assert.equal((await wrong.json()).error, 'invalid_grant');
        // El intento fallido gasta el código.
        assert.equal((await (await exchange()).json()).error, 'invalid_grant');

        const second = pkce();
        const back2 = new URL((await decide(await consentForm(second.challenge), 'allow')).headers.get('location'));
        const ok = await form('/api/oauth/token', { grant_type: 'authorization_code', code: back2.searchParams.get('code'), redirect_uri: redirectUri, client_id: clientId, code_verifier: second.verifier });
        assert.equal(ok.status, 200);
        tokens = await ok.json();
        assert.equal(tokens.token_type, 'Bearer');
        assert.equal(tokens.expires_in, 3600);
        assert.match(tokens.access_token, /^nf_/);
        assert.match(tokens.refresh_token, /^nfr_/);
    });

    await t.test('con el token entra en el MCP del usuario', async () => {
        const names = await mcpTools(tokens.access_token);
        assert.ok(names.includes('ver_contexto'));
    });

    await t.test('cancelar vuelve con access_denied', async () => {
        const res = await decide(await consentForm(pkce().challenge), 'deny');
        assert.equal(new URL(res.headers.get('location')).searchParams.get('error'), 'access_denied');
    });

    await t.test('la renovación cambia los dos tokens y el refresh token usado deja de valer', async () => {
        const refresh = token => form('/api/oauth/token', { grant_type: 'refresh_token', refresh_token: token, client_id: clientId });
        const res = await refresh(tokens.refresh_token);
        assert.equal(res.status, 200);
        const renewed = await res.json();
        assert.notEqual(renewed.access_token, tokens.access_token);
        assert.notEqual(renewed.refresh_token, tokens.refresh_token);
        assert.equal((await (await refresh(tokens.refresh_token)).json()).error, 'invalid_grant');
        const old = await fetch(`${base}/api/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens.access_token}` }, body: '{}' });
        assert.equal(old.status, 401);
        assert.ok((await mcpTools(renewed.access_token)).includes('ver_contexto'));
        tokens = renewed;
    });

    await t.test('se ve en Mi Perfil y al revocarlo deja de valer', async () => {
        const { accesos } = await (await browser.request('/api/user/mcp-tokens')).json();
        const conexion = accesos.find(a => a.client_id === clientId && !a.revoked_at);
        assert.equal(conexion.name, 'Claude pruebas (localhost)');
        assert.equal((await browser.request(`/api/user/mcp-tokens/${conexion.id}`, { method: 'DELETE' })).status, 200);
        const res = await form('/api/oauth/token', { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId });
        assert.equal((await res.json()).error, 'invalid_grant');
        const mcp = await fetch(`${base}/api/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens.access_token}` }, body: '{}' });
        assert.equal(mcp.status, 401);
    });

    await t.test('un cliente con secreto tiene que presentarlo', async () => {
        const res = await register({ client_name: 'Con secreto', redirect_uris: [redirectUri], token_endpoint_auth_method: 'client_secret_basic' });
        const confidential = await res.json();
        assert.match(confidential.client_secret, /^nfs_/);
        const noSecret = await form('/api/oauth/token', { grant_type: 'refresh_token', refresh_token: 'nfr_x', client_id: confidential.client_id });
        assert.equal(noSecret.status, 401);
        const basic = `Basic ${Buffer.from(`${confidential.client_id}:${confidential.client_secret}`).toString('base64')}`;
        const withSecret = await form('/api/oauth/token', { grant_type: 'refresh_token', refresh_token: 'nfr_x' }, { authorization: basic });
        assert.equal((await withSecret.json()).error, 'invalid_grant');
    });
});
