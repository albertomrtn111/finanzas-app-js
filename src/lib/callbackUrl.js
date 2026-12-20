// Adónde volver después de iniciar sesión (?callbackUrl=). Solo rutas de la propia app: nunca otra web.
export function safeCallbackUrl(value) {
    if (typeof value !== 'string' || value.length > 2000) return '/';
    if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\') || /[\u0000-\u001f]/.test(value)) return '/';
    return value;
}

export function callbackUrlFromLocation() {
    if (typeof window === 'undefined') return '/';
    return safeCallbackUrl(new URLSearchParams(window.location.search).get('callbackUrl'));
}
