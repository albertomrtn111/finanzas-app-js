import { validateRegistration } from '@/lib/mcp/oauth';
import { oauthError, oauthJson, preflight } from '@/lib/mcp/oauthHttp';
import { registerClient } from '@/lib/mcp/oauthStore';
import { LIMITS, clientIp, hit, minutesText } from '@/lib/rateLimit';

// Registro dinámico de clientes (RFC 7591). Solo se admiten direcciones de vuelta de Claude o de localhost.
export async function POST(request) {
    const limit = hit(`oauth-register:${clientIp(request.headers)}`, LIMITS.oauthRegister);
    if (!limit.allowed) return oauthError('too_many_requests', `Demasiados registros. Vuelve a probar dentro de ${minutesText(limit.retryAfterMs)}.`, 429);
    if (!(request.headers.get('content-type') || '').includes('application/json')) return oauthError('invalid_client_metadata', 'El cuerpo debe ser JSON');
    const body = await request.json().catch(() => null);
    const result = validateRegistration(body);
    if (result.error) return oauthError(result.error, result.description);
    return oauthJson(await registerClient(result.client), 201);
}

export const OPTIONS = preflight;
