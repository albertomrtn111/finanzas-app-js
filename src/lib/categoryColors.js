// Colores de las categorías en los gráficos. Funciones puras: las usan la API, el MCP y las páginas.

// Paleta para elegir rápido, con nombre para el lector de pantalla. Son tonos medios que se
// distinguen entre sí y se leen sobre fondo claro y oscuro.
export const CATEGORY_PALETTE = [
    { color: '#2a78d6', name: 'Azul' },
    { color: '#eb6834', name: 'Naranja' },
    { color: '#0e8fb0', name: 'Turquesa' },
    { color: '#eda100', name: 'Ámbar' },
    { color: '#6250d6', name: 'Violeta' },
    { color: '#e87ba4', name: 'Rosa' },
    { color: '#2f9e6e', name: 'Verde' },
    { color: '#b0553a', name: 'Teja' },
    { color: '#c2408f', name: 'Magenta' },
    { color: '#3d5a80', name: 'Marino' },
    { color: '#8f7a0a', name: 'Oliva' },
    { color: '#7a8a99', name: 'Gris' },
];

const HEX = /^#?([0-9a-f]{6})$/i;
const SHORT_HEX = /^#?([0-9a-f]{3})$/i;

// Lee un color escrito por el usuario o recibido por la API.
// Devuelve { value: '#rrggbb' } (en minúsculas), { value: null } para «sin color» (automático)
// o { error } con un mensaje en español.
export function parseCategoryColor(input) {
    if (input === null || input === undefined) return { value: null };
    if (typeof input !== 'string') return { error: 'El color tiene que ser un código como #2a78d6' };
    const text = input.trim();
    if (!text) return { value: null };
    const long = HEX.exec(text);
    if (long) return { value: `#${long[1].toLowerCase()}` };
    const short = SHORT_HEX.exec(text);
    if (short) return { value: `#${short[1].split('').map(c => c + c).join('').toLowerCase()}` };
    return { error: 'El color tiene que ser un código como #2a78d6' };
}

// Nombre del color de la paleta, si lo es: «Azul». Si no, el código.
export function colorLabel(color) {
    if (!color) return 'Automático';
    return CATEGORY_PALETTE.find(item => item.color === color)?.name ?? color.toUpperCase();
}

// Mapa nombre de categoría → color, solo con las que tienen color elegido.
export function colorMap(categories = []) {
    const map = {};
    for (const category of categories) {
        if (category?.name && category.color) map[category.name] = category.color;
    }
    return map;
}
