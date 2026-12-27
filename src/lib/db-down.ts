/**
 * True when the database did not do its part: unreachable, no free connection,
 * cut off for being too slow, restarting. False when it answered and refused
 * what was asked (no such row, a duplicate, a wrong value).
 *
 * Whoever sent us the request must send it again in the first case; in the
 * second it would be refused the same way every time.
 */
export function dbDown(error: { code?: string | null } | null | undefined): boolean {
    if (!error) return false;
    const code = error.code || "";
    // No code: no answer at all, or a page from something in front of the database.
    // PGRST000 to 003: the API could not reach it. 08 connection, 40 a clash with another write, 53 out of resources,
    // 55P03 a row held by someone else, 57 cut off or restarting, 58 and XX a failure of its own.
    return !code || /^PGRST00[0-3]$|^(08|40|53|57|58|XX)|^55P03$/.test(code);
}
