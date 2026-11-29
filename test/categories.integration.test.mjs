// Categorías: editar el nombre y el color desde la web y la IA, deshacer y aislamiento.
// Necesita AUTH_TEST_URL y una base de datos de pruebas: crea usuarios y accesos MCP.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { client as httpClient } from './helpers/httpClient.mjs';

const base = process.env.AUTH_TEST_URL;
const skip = !base;
const run = randomUUID().slice(0, 8);

async function user(label, ipLast) {
    const c = httpClient(base, `10.91.${run.charCodeAt(2) % 200}.${ipLast}`);
    const email = `categorias-${label}-${run}@nextfinance.test`;
    const res = await c.json('/api/auth/register', 'POST', { email, password: 'clave-categorias-1', name: `Categorías ${label}`, accountMode: 'PERSONAL' });
    assert.equal(res.status, 201, await res.clone().text());
    assert.equal(await c.login(email, 'clave-categorias-1'), null);
    const access = await c.json('/api/user/mcp-tokens', 'POST', { name: 'Pruebas' });
    const { token, url } = await access.json();
    const mcp = new Client({ name: `categorias-${label}`, version: '1.0.0' });
    await mcp.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    return { c, mcp };
}

async function call(mcp, name, args = {}) {
    const result = await mcp.callTool({ name, arguments: args });
    const text = result.content?.[0]?.text ?? '';
    return result.isError ? { error: text } : JSON.parse(text);
}

const categories = async (c, type = 'expense') => (await c.request(`/api/categories?type=${type}`)).json();
const find = async (c, name, type) => (await categories(c, type)).find(cat => cat.name === name);

test('categorías: editar nombre y color', { skip }, async t => {
    const a = await user('a', 1);
    const b = await user('b', 2);
    t.after(async () => { await a.mcp.close(); await b.mcp.close(); });

    await t.test('crear con color lo guarda normalizado; un color no válido da 400', async () => {
        assert.equal((await a.c.json('/api/categories', 'POST', { name: `Casa ${run}`, type: 'expense', color: '#2A78D6' })).status, 200);
        assert.equal((await find(a.c, `Casa ${run}`)).color, '#2a78d6');
        assert.equal((await a.c.json('/api/categories', 'POST', { name: 'Mala', type: 'expense', color: 'rojo' })).status, 400);
        assert.equal((await a.c.json('/api/categories', 'POST', { name: `Sin color ${run}`, type: 'income' })).status, 200);
        assert.equal((await find(a.c, `Sin color ${run}`, 'income')).color, null);
    });

    await t.test('cambiar nombre y color a la vez arrastra movimientos, presupuestos y reglas, y se deshace junto', async () => {
        const old = `Casa ${run}`;
        const renamed = `Hogar ${run}`;
        assert.ok([200, 201].includes((await a.c.json('/api/expenses', 'POST', { date: '2026-11-03', amount: '40.00', category: old })).status));
        assert.ok([200, 201].includes((await a.c.json('/api/budgets', 'POST', { budgets: [{ category: old, monthly_amount: '300' }] })).status));
        const rule = await a.c.json('/api/classification-rules', 'POST', { merchant: `TIENDA ${run}`, direction: 'OUT', destination: 'EXPENSE', category: old });
        assert.equal(rule.status, 201, await rule.clone().text());

        const edit = await a.c.json('/api/categories', 'PUT', { type: 'expense', oldName: old, newName: renamed, color: '#c2408f' });
        assert.equal(edit.status, 200, await edit.clone().text());
        assert.equal((await edit.json()).categoria.color, '#c2408f');
        assert.equal(await find(a.c, old), undefined);
        assert.equal((await find(a.c, renamed)).color, '#c2408f');
        const expenses = await (await a.c.request('/api/expenses')).text();
        assert.ok(expenses.includes(renamed) && !expenses.includes(`"${old}"`));
        assert.ok((await (await a.c.request('/api/budgets')).text()).includes(renamed));
        assert.ok((await (await a.c.request('/api/classification-rules')).text()).includes(renamed), 'la regla se renombra con la categoría');

        const history = await call(a.mcp, 'historial_cambios', { fuente: 'WEB', limite: 50 });
        const colorEntry = history.find(entry => entry.tool === 'web:categorias:color');
        const renameEntry = history.find(entry => entry.tool === 'web:categorias:renombrar');
        assert.ok(colorEntry && renameEntry);
        assert.ok(colorEntry.batch_id && colorEntry.batch_id === renameEntry.batch_id, 'nombre y color van en el mismo lote');

        const undo = await call(a.mcp, 'deshacer_cambio', { lote: colorEntry.batch_id });
        assert.equal(undo.reverted.length, 2, JSON.stringify(undo));
        assert.equal((await find(a.c, old)).color, '#2a78d6');
        assert.equal(await find(a.c, renamed), undefined);
        assert.ok((await (await a.c.request('/api/expenses')).text()).includes(old));
    });

    await t.test('solo el color, y volver a automático', async () => {
        const name = `Casa ${run}`;
        assert.equal((await a.c.json('/api/categories', 'PUT', { type: 'expense', oldName: name, color: '#3d5a80' })).status, 200);
        assert.equal((await find(a.c, name)).color, '#3d5a80');
        assert.equal((await a.c.json('/api/categories', 'PUT', { type: 'expense', oldName: name, color: null })).status, 200);
        assert.equal((await find(a.c, name)).color, null);
        assert.equal((await a.c.json('/api/categories', 'PUT', { type: 'expense', oldName: name, color: '#zzzzzz' })).status, 400);
    });

    await t.test('la IA crea, edita y ve los colores', async () => {
        const created = await call(a.mcp, 'gestionar_categoria', { accion: 'crear', tipo: 'gasto', nombre: `Viajes ${run}`, color: '#2f9e6e' });
        assert.equal(created.categoria.color, '#2f9e6e');
        const edited = await call(a.mcp, 'gestionar_categoria', { accion: 'editar', tipo: 'gasto', nombre: `Viajes ${run}`, color: '#eda100' });
        assert.equal(edited.categoria.color, '#eda100');
        const bad = await call(a.mcp, 'gestionar_categoria', { accion: 'editar', tipo: 'gasto', nombre: `Viajes ${run}`, color: 'verde' });
        assert.ok(bad.error);
        const config = await call(a.mcp, 'ver_configuracion_personal');
        assert.equal(config.categorias_gasto.find(cat => cat.nombre === `Viajes ${run}`).color, '#eda100');
    });

    await t.test('otro usuario no puede cambiar las categorías de A', async () => {
        const res = await b.c.json('/api/categories', 'PUT', { type: 'expense', oldName: `Casa ${run}`, color: '#000000' });
        assert.equal(res.status, 404);
        assert.equal((await find(a.c, `Casa ${run}`)).color, null);
        assert.ok((await call(b.mcp, 'gestionar_categoria', { accion: 'editar', tipo: 'gasto', nombre: `Viajes ${run}`, color: '#000000' })).error);
    });
});
