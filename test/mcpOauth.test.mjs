import test from 'node:test';
import assert from 'node:assert/strict';
import {
    accessName, authorizationServerMetadata, clientCredentials, consentToken, isAllowedRedirectUri, matchesRegisteredRedirect,
    pkceChallenge, protectedResourceMetadata, redirectWith, sameResource, validateAuthorizationParams, validateRegistration,
    verifyConsentToken, verifyPkce,
} from '../src/lib/mcp/oauth.js';
import { safeCallbackUrl } from '../src/lib/callbackUrl.js';

const base = 'https://finanzas.example.com';
const env = {};
const verifier = 'a'.repeat(43) + '-._~';
const challenge = pkceChallenge(verifier);

test('metadatos: recurso, servidor de autorización y endpoints', () => {
    const resource = protectedResourceMetadata(base);
    assert.equal(resource.resource, `${base}/api/mcp`);
    assert.deepEqual(resource.authorization_servers, [base]);
    const server = authorizationServerMetadata(base);
    assert.equal(server.issuer, base);
    assert.equal(server.authorization_endpoint, `${base}/oauth/authorize`);
    assert.equal(server.token_endpoint, `${base}/api/oauth/token`);
    assert.equal(server.registration_endpoint, `${base}/api/oauth/register`);
    assert.deepEqual(server.code_challenge_methods_supported, ['S256']);
});

test('direcciones de vuelta: solo Claude y localhost', () => {
    for (const uri of ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback', 'http://localhost:43123/callback', 'http://127.0.0.1:5000/cb', 'http://[::1]:8080/cb']) {
        assert.ok(isAllowedRedirectUri(uri, env), uri);
    }
    for (const uri of ['http://claude.ai/api/mcp/auth_callback', 'https://claude.ai.evil.com/cb', 'https://evil.com/cb', 'https://claude.ai:8443/cb',
        'https://claude.ai/cb#x', 'https://user:pw@claude.ai/cb', 'javascript:alert(1)', 'nada', '', null, 'https://claude.ai/' + 'x'.repeat(600)]) {
        assert.equal(isAllowedRedirectUri(uri, env), false, String(uri));
    }
    assert.ok(isAllowedRedirectUri('https://chatgpt.com/cb', { MCP_OAUTH_REDIRECT_HOSTS: 'chatgpt.com' }));
});

test('registro dinámico: valida y normaliza', () => {
    const ok = validateRegistration({ client_name: '  Claude\n ', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], grant_types: ['authorization_code', 'refresh_token'], token_endpoint_auth_method: 'client_secret_post' }, env);
    assert.deepEqual(ok.client, { name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], token_endpoint_auth_method: 'client_secret_post', grant_types: ['authorization_code', 'refresh_token'] });
    assert.equal(validateRegistration({ redirect_uris: ['http://localhost:3333/cb'] }, env).client.token_endpoint_auth_method, 'none');
    assert.equal(validateRegistration({ redirect_uris: ['http://localhost:3333/cb'] }, env).client.name, 'Aplicación sin nombre');
    assert.equal(validateRegistration({ redirect_uris: ['https://evil.com/cb'] }, env).error, 'invalid_redirect_uri');
    assert.equal(validateRegistration({ redirect_uris: [] }, env).error, 'invalid_redirect_uri');
    assert.equal(validateRegistration({ redirect_uris: ['http://localhost/cb'], grant_types: ['client_credentials'] }, env).error, 'invalid_client_metadata');
    assert.equal(validateRegistration({ redirect_uris: ['http://localhost/cb'], token_endpoint_auth_method: 'private_key_jwt' }, env).error, 'invalid_client_metadata');
    assert.equal(validateRegistration({ redirect_uris: ['http://localhost/cb'], response_types: ['token'] }, env).error, 'invalid_client_metadata');
    assert.equal(validateRegistration(null, env).error, 'invalid_client_metadata');
});

test('la dirección de vuelta pedida coincide con la registrada (con puerto libre en localhost)', () => {
    const registered = ['https://claude.ai/api/mcp/auth_callback', 'http://localhost:3000/callback'];
    assert.ok(matchesRegisteredRedirect('https://claude.ai/api/mcp/auth_callback', registered));
    assert.ok(matchesRegisteredRedirect('http://localhost:51234/callback', registered));
    assert.equal(matchesRegisteredRedirect('http://localhost:51234/otra', registered), false);
    assert.equal(matchesRegisteredRedirect('https://claude.ai/api/mcp/auth_callback/', registered), false);
    assert.equal(matchesRegisteredRedirect('https://claude.com/api/mcp/auth_callback', registered), false);
    assert.equal(matchesRegisteredRedirect(undefined, registered), false);
});

test('parámetros de autorización: code, PKCE S256, recurso y permiso', () => {
    const good = { response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', resource: `${base}/api/mcp`, scope: 'finanzas', state: 'xyz' };
    assert.equal(validateAuthorizationParams(good, base), null);
    assert.equal(validateAuthorizationParams({ ...good, resource: undefined, scope: undefined }, base), null);
    assert.equal(validateAuthorizationParams({ ...good, resource: `${base}/api/mcp/` }, base), null);
    assert.equal(validateAuthorizationParams({ ...good, response_type: 'token' }, base).error, 'unsupported_response_type');
    assert.equal(validateAuthorizationParams({ ...good, code_challenge: undefined }, base).error, 'invalid_request');
    assert.equal(validateAuthorizationParams({ ...good, code_challenge_method: 'plain' }, base).error, 'invalid_request');
    assert.equal(validateAuthorizationParams({ ...good, resource: 'https://otro.com/api/mcp' }, base).error, 'invalid_target');
    assert.equal(validateAuthorizationParams({ ...good, scope: 'admin' }, base).error, 'invalid_scope');
    assert.ok(sameResource(`${base}/api/mcp`, base));
    assert.equal(sameResource(`${base}/api`, base), false);
});

test('PKCE: solo el verificador correcto', () => {
    assert.ok(verifyPkce(verifier, challenge));
    assert.equal(verifyPkce('b'.repeat(43), challenge), false);
    assert.equal(verifyPkce('corto', pkceChallenge('corto')), false);
    assert.equal(verifyPkce(undefined, challenge), false);
    // Ejemplo del RFC 7636.
    assert.equal(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

test('firma de la pantalla de permiso: ligada al usuario y a la petición', () => {
    const params = { client_id: 'nfc_1', redirect_uri: 'https://claude.ai/api/mcp/auth_callback', code_challenge: challenge, state: 's' };
    const token = consentToken(7, params, 'secreto');
    assert.ok(verifyConsentToken(token, 7, params, 'secreto'));
    assert.equal(verifyConsentToken(token, 8, params, 'secreto'), false);
    assert.equal(verifyConsentToken(token, 7, { ...params, state: 'otro' }, 'secreto'), false);
    assert.equal(verifyConsentToken(token, 7, params, 'otro-secreto'), false);
    assert.equal(verifyConsentToken(token, 7, params, ''), false);
    assert.equal(verifyConsentToken(undefined, 7, params, 'secreto'), false);
});

test('credenciales del cliente: Basic, en el cuerpo o público', () => {
    const basic = new Headers({ authorization: `Basic ${Buffer.from('nfc_a:nfs_b').toString('base64')}` });
    assert.deepEqual(clientCredentials(basic, new URLSearchParams()), { clientId: 'nfc_a', clientSecret: 'nfs_b', method: 'client_secret_basic' });
    assert.deepEqual(clientCredentials(new Headers(), new URLSearchParams('client_id=nfc_a&client_secret=nfs_b')), { clientId: 'nfc_a', clientSecret: 'nfs_b', method: 'client_secret_post' });
    assert.deepEqual(clientCredentials(new Headers(), new URLSearchParams('client_id=nfc_a')), { clientId: 'nfc_a', clientSecret: null, method: 'none' });
    assert.equal(clientCredentials(new Headers(), new URLSearchParams()), null);
});

test('vuelta a la aplicación y nombre del acceso', () => {
    assert.equal(redirectWith('https://claude.ai/cb?x=1', { code: 'abc', state: 'é', error: undefined }), 'https://claude.ai/cb?x=1&code=abc&state=%C3%A9');
    assert.equal(accessName('Claude', 'https://claude.ai/api/mcp/auth_callback'), 'Claude (claude.ai)');
    assert.equal(accessName('claude.ai', 'https://claude.ai/cb'), 'claude.ai');
    assert.equal(accessName('x'.repeat(100), 'http://localhost:1/cb').length, 80);
});

test('después de iniciar sesión solo se vuelve a rutas de la app', () => {
    assert.equal(safeCallbackUrl('/oauth/authorize?client_id=a&b=c'), '/oauth/authorize?client_id=a&b=c');
    for (const value of ['https://evil.com', '//evil.com', '/\\evil.com', 'evil', '', null, undefined, '/a\nb']) assert.equal(safeCallbackUrl(value), '/', String(value));
});
