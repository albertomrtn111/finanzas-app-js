import { baseUrl, protectedResourceMetadata } from '@/lib/mcp/oauth';
import { oauthJson, preflight } from '@/lib/mcp/oauthHttp';

// Metadatos del recurso protegido (RFC 9728): dónde iniciar sesión para usar el MCP.
export function GET(request) {
    return oauthJson(protectedResourceMetadata(baseUrl(request)));
}

export const OPTIONS = preflight;
