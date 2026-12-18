/**
 * The Admin API token for a business's Shopify store.
 *
 * Apps made in Shopify's Dev Dashboard (the only kind a store can create since
 * 2026) show no token in the admin: the app's Client ID and Client secret are
 * exchanged for one with the client credentials grant, and that token lasts
 * 24 hours. An older custom app's fixed token (shpat_…) still works and is
 * used when no Client ID is set.
 *
 * Not in shopify.ts on purpose: that file is "use server", so everything it
 * exports is callable from the browser, and this must never be.
 */

type ShopifyConfig = {
    storeDomain?: string;
    accessToken?: string;
    clientId?: string;
    clientSecret?: string;
} | null | undefined;

const cache = new Map<string, { token: string; expiresAt: number }>();

export function cleanShopDomain(domain: string): string {
    return domain.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase();
}

export async function shopifyAccessToken(cfg: ShopifyConfig, legacyToken?: string | null): Promise<string | null> {
    const clientId = cfg?.clientId?.trim();
    const clientSecret = cfg?.clientSecret?.trim();
    const domain = cfg?.storeDomain ? cleanShopDomain(cfg.storeDomain) : "";

    if (clientId && clientSecret && domain) {
        const key = `${domain}|${clientId}`;
        const hit = cache.get(key);
        if (hit && hit.expiresAt > Date.now()) return hit.token;

        const res = await fetch(`https://${domain}/admin/oauth/access_token`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret }),
            cache: "no-store",
        });
        if (!res.ok) {
            const body = (await res.text()).trim();
            const detail = body.startsWith("<") ? "" : `: ${body.slice(0, 200)}`; // an HTML error page says nothing useful
            throw new Error(`Shopify refused the Client ID / secret (${res.status})${detail}`);
        }
        const json = await res.json();
        if (!json?.access_token) throw new Error("Shopify returned no access token.");
        // Renew five minutes early so a request never goes out with a token about to lapse.
        const life = Math.max(60, (Number(json.expires_in) || 86399) - 300);
        cache.set(key, { token: json.access_token, expiresAt: Date.now() + life * 1000 });
        return json.access_token;
    }

    return cfg?.accessToken?.trim() || legacyToken?.trim() || null;
}
