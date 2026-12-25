/** Navigation hints only; database policies remain the authorization boundary. */
export function canOpenPage(path: string, role: string | null, allowed: string[], systemAdmin = false) {
    const normalizedRole = (role || "").trim().toLowerCase().replace(/_/g, " ");
    if (systemAdmin || ["owner", "admin", "platform admin", "super admin"].includes(normalizedRole)) return true;
    // Settings opens for everyone: staff see only their own preferences there.
    if (["/dashboard", "/guide", "/getting-started", "/settings"].includes(path) || path === "/my-hr" || path.startsWith("/my-hr/")) return true;
    // Return / exchange requests: the whole team makes them and follows them.
    if (path === "/requests" || path.startsWith("/requests/")) return true;
    const normalize = (route: string) => route.replace(/^\/easy-orders(?=\/|$)/, "/platform-orders");
    // The WhatsApp conversations and the map of the confirmation go with confirming store orders.
    if (path === "/whatsapp" || path.startsWith("/whatsapp/") || path === "/confirm-map") path = "/platform-orders";
    return allowed.some(route => {
        const prefix = normalize(route);
        const target = normalize(path);
        return prefix !== "/" && (target === prefix || target.startsWith(`${prefix}/`));
    });
}
