import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { cliDatabaseUrl } from '../prisma/cliUrl.mjs';

test('la CLI de Prisma comprueba el certificado cuando la app lo comprueba', () => {
    const url = new URL(cliDatabaseUrl('postgresql://app.ref:clave@h:5432/postgres?sslmode=verify-full&sslrootcert=/app/certs/ca.crt&connection_limit=8'));
    assert.equal(url.searchParams.get('sslmode'), 'require');
    assert.equal(url.searchParams.get('sslaccept'), 'strict');
    assert.equal(url.searchParams.get('sslcert'), '/app/certs/ca.crt');
    assert.equal(url.searchParams.get('sslrootcert'), null);
    assert.equal(url.username, 'app.ref');
    assert.equal(url.password, 'clave');
});

test('las demás URL no cambian', () => {
    const local = 'postgresql://postgres:postgres@localhost:54329/nextfinance_test?connection_limit=1&pgbouncer=true';
    assert.equal(cliDatabaseUrl(local), local);
    assert.equal(cliDatabaseUrl(undefined), '');
    assert.equal(cliDatabaseUrl('no es una url'), 'no es una url');
});

test('el certificado raíz de Supabase es una autoridad y no ha caducado', () => {
    const cert = new X509Certificate(readFileSync(new URL('../certs/supabase-ca-2021.crt', import.meta.url)));
    assert.ok(cert.ca);
    assert.match(cert.subject, /Supabase Root 2021 CA/);
    assert.ok(new Date(cert.validTo) > new Date());
});
