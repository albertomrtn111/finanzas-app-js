import Image from 'next/image';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { consentToken, redirectWith } from '@/lib/mcp/oauth';
import { checkAuthorizationRequest } from '@/lib/mcp/oauthStore';

export const metadata = { title: 'Conectar con NextFinance', robots: { index: false } };

// Dirección pública de la app: NEXTAUTH_URL o, si falta, la de la petición.
async function base() {
    if (process.env.NEXTAUTH_URL) return process.env.NEXTAUTH_URL.replace(/\/+$/, '');
    const list = await headers();
    const host = list.get('x-forwarded-host') || list.get('host');
    const proto = list.get('x-forwarded-proto') || 'http';
    return `${proto}://${host}`;
}

function Card({ children }) {
    return (
        <main className="auth-container">
            <div className="auth-card">
                <div className="auth-logo">
                    <Image src="/NextFinance.png" alt="" width={48} height={48} priority style={{ borderRadius: '12px' }} />
                </div>
                {children}
            </div>
        </main>
    );
}

// Pantalla de permiso del inicio de sesión con OAuth del MCP (Claude en la web y el móvil).
export default async function AuthorizePage({ searchParams }) {
    const raw = await searchParams;
    const origin = await base();
    const check = await checkAuthorizationRequest(raw, origin);
    if (check.fatal) {
        return (
            <Card>
                <h1 className="auth-title">No se puede conectar</h1>
                <p className="auth-subtitle" role="alert">{check.fatal}</p>
            </Card>
        );
    }
    const { client, params } = check;
    if (check.error) redirect(redirectWith(params.redirect_uri, { error: check.error.error, error_description: check.error.description, state: params.state, iss: origin }));

    const session = await getServerSession(authOptions);
    const userId = Number(session?.user?.id);
    if (!Number.isSafeInteger(userId) || userId < 1) {
        const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== undefined)).toString();
        redirect(`/login?callbackUrl=${encodeURIComponent(`/oauth/authorize?${query}`)}`);
    }

    const returnHost = new URL(params.redirect_uri).host;
    const consent = consentToken(userId, params, process.env.NEXTAUTH_SECRET);
    return (
        <Card>
            <h1 className="auth-title">Conectar {client.name}</h1>
            <p className="auth-subtitle">
                <strong>{client.name}</strong> quiere entrar en tu NextFinance para consultar y registrar tus finanzas:
                lo personal y tus empresas.
            </p>
            <ul className="text-muted text-sm" style={{ margin: '0 0 1.25rem', paddingLeft: '1.25rem', lineHeight: 1.6 }}>
                <li>Entrará con tu cuenta, <strong>{session.user.email || session.user.name}</strong>, y solo en tus datos.</li>
                <li>Podrá crear, editar y borrar movimientos. Cada cambio queda en el historial y se puede deshacer.</li>
                <li>Después volverás a <strong>{returnHost}</strong>.</li>
                <li>Puedes quitarle el acceso cuando quieras en Mi Perfil, en «Conectar tu IA».</li>
            </ul>
            <form method="post" action="/api/oauth/authorize">
                {Object.entries(params).filter(([, value]) => value !== undefined).map(([key, value]) => (
                    <input key={key} type="hidden" name={key} value={value} />
                ))}
                <input type="hidden" name="consent" value={consent} />
                <div style={{ display: 'flex', gap: '0.75rem' }}>
                    <button type="submit" name="decision" value="deny" className="btn btn-secondary w-full">Cancelar</button>
                    <button type="submit" name="decision" value="allow" className="btn btn-primary w-full">Permitir</button>
                </div>
            </form>
        </Card>
    );
}
