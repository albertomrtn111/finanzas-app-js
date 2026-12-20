import { authorizationServerMetadata, baseUrl } from '@/lib/mcp/oauth';
import { oauthJson, preflight } from '@/lib/mcp/oauthHttp';

// Metadatos del servidor de autorización (RFC 8414).
export function GET(request) {
    return oauthJson(authorizationServerMetadata(baseUrl(request)));
}

export const OPTIONS = preflight;
