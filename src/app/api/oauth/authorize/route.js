import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { baseUrl, redirectWith, verifyConsentToken } from '@/lib/mcp/oauth';
import { checkAuthorizationRequest, createAuthorizationCode } from '@/lib/mcp/oauthStore';

export const runtime = 'nodejs';

const page = (text, status) => new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
const goTo = url => new Response(null, { status: 303, headers: { Location: url, 'Cache-Control': 'no-store' } });

// Respuesta de la pantalla de permiso (/oauth/authorize): «Permitir» crea un código de un solo uso y
// vuelve a la aplicación; «Cancelar» vuelve con access_denied.
export async function POST(request) {
    const base = baseUrl(request);
    // Solo desde la propia pantalla de permiso: un formulario de otra web no puede conceder el acceso.
    // Con Referrer-Policy no-referrer el navegador manda «Origin: null» en los formularios; lo que
    // protege de verdad es la firma consent de la pantalla.
    const origin = request.headers.get('origin');
    if (origin && origin !== 'null' && origin !== new URL(base).origin) return page('Petición no permitida', 403);

    const session = await getServerSession(authOptions);
    const userId = Number(session?.user?.id);
    if (!Number.isSafeInteger(userId) || userId < 1) return page('Tu sesión ha caducado. Vuelve a la aplicación y conecta de nuevo.', 401);

    const form = Object.fromEntries((await request.formData()).entries());
    const check = await checkAuthorizationRequest(form, base);
    if (check.fatal) return page(check.fatal, 400);
    const { client, params } = check;
    if (!verifyConsentToken(form.consent, userId, params, process.env.NEXTAUTH_SECRET)) return page('La pantalla de permiso ha caducado. Vuelve a la aplicación y conecta de nuevo.', 403);
    if (check.error) return goTo(redirectWith(params.redirect_uri, { error: check.error.error, error_description: check.error.description, state: params.state, iss: base }));
    if (form.decision !== 'allow') return goTo(redirectWith(params.redirect_uri, { error: 'access_denied', error_description: 'Has cancelado la conexión', state: params.state, iss: base }));

    const code = await createAuthorizationCode({ clientId: client.client_id, userId, redirectUri: params.redirect_uri, codeChallenge: params.code_challenge });
    return goTo(redirectWith(params.redirect_uri, { code, state: params.state, iss: base }));
}
