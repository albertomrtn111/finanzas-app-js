// La CLI de Prisma (migrate) y el driver pg de la app no llaman igual a las opciones de TLS. La
// DATABASE_URL se escribe como la entiende pg (sslmode=verify-full&sslrootcert=…) y aquí se traduce
// para la CLI. Sin esto, Prisma aceptaría cualquier certificado al aplicar las migraciones.
export function cliDatabaseUrl(url) {
    if (!url) return '';
    let parsed;
    try {
        parsed = new URL(url);
    } catch {
        return url; // La CLI ya da un error claro con una URL mal escrita.
    }
    const params = parsed.searchParams;
    if (params.get('sslmode') !== 'verify-full') return url;
    const rootCert = params.get('sslrootcert');
    params.set('sslmode', 'require');
    params.set('sslaccept', 'strict');
    params.delete('sslrootcert');
    if (rootCert) params.set('sslcert', rootCert); // En Prisma, sslcert es el certificado raíz.
    return parsed.toString();
}
