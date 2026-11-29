import test from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORY_PALETTE, colorLabel, colorMap, parseCategoryColor } from '../src/lib/categoryColors.js';
import { toSlices } from '../src/lib/resumenView.js';

test('el color se lee como #rrggbb en minúsculas, o null para automático', () => {
    assert.deepEqual(parseCategoryColor('#2A78D6'), { value: '#2a78d6' });
    assert.deepEqual(parseCategoryColor('2a78d6'), { value: '#2a78d6' });
    assert.deepEqual(parseCategoryColor('#abc'), { value: '#aabbcc' });
    assert.deepEqual(parseCategoryColor(null), { value: null });
    assert.deepEqual(parseCategoryColor(''), { value: null });
    assert.deepEqual(parseCategoryColor(undefined), { value: null });
    for (const bad of ['rojo', '#12345', '#1234567', 'url(x)', 123, '#ggg']) assert.ok(parseCategoryColor(bad).error, String(bad));
});

test('nombre del color de la paleta y mapa por categoría', () => {
    assert.equal(colorLabel('#2a78d6'), 'Azul');
    assert.equal(colorLabel('#123456'), '#123456');
    assert.equal(colorLabel(null), 'Automático');
    assert.equal(new Set(CATEGORY_PALETTE.map(item => item.color)).size, CATEGORY_PALETTE.length);
    assert.deepEqual(colorMap([{ name: 'Casa', color: '#2a78d6' }, { name: 'Ocio', color: null }]), { Casa: '#2a78d6' });
});

test('el gráfico usa el color elegido y la paleta para las que no tienen', () => {
    const slices = toSlices([{ name: 'Casa', value: 500 }, { name: 'Ocio', value: 100 }], 'Otras', { Ocio: '#c2408f' });
    assert.equal(slices.find(s => s.name === 'Ocio').color, '#c2408f');
    assert.equal(slices.find(s => s.name === 'Casa').color, 'var(--chart-1)');
    // Las agrupadas en «Otras» llevan el color neutro aunque tengan color propio.
    const many = toSlices(['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((name, i) => ({ name, value: 100 - i })), 'Otras', { G: '#c2408f' });
    assert.equal(many.at(-1).color, 'var(--chart-other)');
});
