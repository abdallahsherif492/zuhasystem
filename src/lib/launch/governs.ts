/**
 * Egypt's governorates as Meta knows them, with the towns an ad is shown in (read from Meta itself, 30 Dec 2026). Cairo, Giza and
 * Alexandria are taken whole; elsewhere the towns, not the villages. North Sinai has none: couriers do not reach it.
 */
export type Part = "greater" | "delta" | "canal" | "upper" | "edge";
export interface Governorate { /** Meta's own key. */ key: string; name: string; /** As our orders write it (lib/governorates.ts). */ ours: string; part: Part; /** Meta's keys of its towns; none: the whole of it. */ towns: string[] }
export const PARTS: Record<Part, string> = { greater: "القاهرة الكبرى والإسكندرية", delta: "الدلتا", canal: "القناة", upper: "الصعيد", edge: "البحر الأحمر والحدود" };
export const GOVERNS: Governorate[] = [
    { key: "1001", name: "القاهرة", ours: "Cairo", part: "greater", towns: [] },
    { key: "998", name: "الجيزة", ours: "Giza", part: "greater", towns: [] },
    { key: "996", name: "الإسكندرية", ours: "Alexandria", part: "greater", towns: [] },
    { key: "1002", name: "القليوبية", ours: "Qaliubiya", part: "delta", towns: ["658220", "659612", "667968", "668716", "669214"] },
    { key: "1004", name: "الشرقية", ours: "Sharkia", part: "delta", towns: ["655654", "655815", "658219", "661384", "666346", "669386"] },
    { key: "991", name: "الدقهلية", ours: "Dakahlia", part: "delta", towns: ["657639", "658381", "658760", "665998", "666570", "668642", "669029"] },
    { key: "995", name: "الغربية", ours: "Gharbiya", part: "delta", towns: ["659712", "664347", "668422", "669100", "669541"] },
    { key: "999", name: "المنوفية", ours: "Monufia", part: "delta", towns: ["657419", "666344", "668214", "668301", "668631"] },
    { key: "993", name: "البحيرة", ours: "Beheira", part: "delta", towns: ["658579", "663927", "668247"] },
    { key: "1011", name: "كفر الشيخ", ours: "Kafr Al Sheikh", part: "delta", towns: ["658854", "664774"] },
    { key: "1010", name: "دمياط", ours: "Damietta", part: "delta", towns: ["658593", "658881", "668241"] },
    { key: "1009", name: "بورسعيد", ours: "Port Said", part: "canal", towns: ["667914"] },
    { key: "997", name: "الإسماعيلية", ours: "Ismailia", part: "canal", towns: ["661845"] },
    { key: "1005", name: "السويس", ours: "Suez", part: "canal", towns: ["668918"] },
    { key: "994", name: "الفيوم", ours: "Fayoum", part: "upper", towns: ["661425"] },
    { key: "1008", name: "بني سويف", ours: "Beni Suef", part: "upper", towns: ["658327"] },
    { key: "1000", name: "المنيا", ours: "Minya", part: "upper", towns: ["665907", "666347"] },
    { key: "1007", name: "أسيوط", ours: "Assiut", part: "upper", towns: ["657643"] },
    { key: "1014", name: "سوهاج", ours: "Sohag", part: "upper", towns: ["661590", "668902", "669012"] },
    { key: "1013", name: "قنا", ours: "Qena", part: "upper", towns: ["666965", "668152"] },
    { key: "4194", name: "الأقصر", ours: "Luxor", part: "upper", towns: ["665772"] },
    { key: "1006", name: "أسوان", ours: "Aswan", part: "upper", towns: ["657665"] },
    { key: "992", name: "البحر الأحمر", ours: "Red Sea", part: "edge", towns: ["661713"] },
    { key: "1012", name: "مطروح", ours: "Matrouh", part: "edge", towns: ["666040"] },
    { key: "1003", name: "الوادي الجديد", ours: "New Valley", part: "edge", towns: ["659616"] },
    { key: "1015", name: "جنوب سيناء", ours: "South Sinai", part: "edge", towns: ["668593"] },
];
/** Never shown in: no courier of ours goes there. */
export const OUT = { key: "1016", name: "شمال سيناء", ours: "North Sinai" };
export const governOf = (key: string) => GOVERNS.find(g => g.key === key);

/** What our own orders say of each one (get by RPC launch_places): of a hundred orders placed, how many were delivered. */
export interface Place { key: string; orders: number; delivered: number; returned: number; /** Out of 100 placed. */ good: number; /** Out of 100 sent. */ back: number; ship: number; /** Much worse than the rest, on enough orders to say so. */ weak: boolean }
/** One line for each governorate: names are folded by the caller. A place is weak when, on 30 orders or more, it brings under 70% of what the average place does. */
export function placesOf(rows: { ours: string; orders: number; delivered: number; returned: number; ship: number | null }[]): Place[] {
    const all = rows.reduce((a, r) => ({ n: a.n + r.orders, d: a.d + r.delivered }), { n: 0, d: 0 }), mean = all.n ? all.d / all.n : 0;
    return GOVERNS.flatMap(g => {
        // New Cairo is its own name in our orders and Cairo to Meta.
        const mine = rows.filter(r => r.ours === g.ours || g.ours === "Cairo" && r.ours === "New Cairo"), orders = mine.reduce((a, r) => a + r.orders, 0), delivered = mine.reduce((a, r) => a + r.delivered, 0), returned = mine.reduce((a, r) => a + r.returned, 0);
        if (!orders) return [];
        const paid = mine.filter(r => r.ship), ship = paid.reduce((a, r) => a + (r.ship || 0) * r.orders, 0) / Math.max(1, paid.reduce((a, r) => a + r.orders, 0));
        return [{ key: g.key, orders, delivered, returned, good: Math.round(100 * delivered / orders), back: Math.round(100 * returned / Math.max(1, delivered + returned)), ship: Math.round(ship), weak: orders >= 30 && delivered / orders < 0.7 * mean }];
    });
}
