import type { Launch, PageText, Shot, Theme } from "./types";
import { DESIGNS, styleOf, TINTS, type Tint } from "./designs";
import { picked } from "./types";

/**
 * The store's page of a product: a design (the first one is here, the rest in designs.ts) in one of the colours, filled with the words and the pictures that were chosen.
 * Learned from the shop's short pages that sell (CS37, PJ2, CC5, S88: a page that comes to the point, and the order form right
 * under it), so nothing here is written by a model: it fills the words, never the design. EasyOrders draws the form itself after
 * this part (`product_details_and_checkout_form`), in the same page.
 */

const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;").trim();
const lines = (s: string) => esc(s).replace(/\n+/g, "<br>");
export const scopeOf = (code: string) => `z-${code.toLowerCase().replace(/[^a-z0-9]/g, "") || "p"}`;

const css = (c: string, t: Tint) => `.${c}{background:${t.base};color:${t.ink};line-height:1.7;font-family:inherit;border-radius:22px;overflow:hidden;text-align:right}.${c} *{box-sizing:border-box}
.${c} h2,.${c} h3,.${c} p,.${c} figure,.${c} ol{margin:0;padding:0}.${c} h2,.${c} h3{color:inherit;text-wrap:balance}.${c} h2{font-size:clamp(33px,5.4vw,64px);line-height:1.18;font-weight:850;letter-spacing:-.02em}.${c} h3{font-size:clamp(24px,3.3vw,38px);line-height:1.3;font-weight:800}
.${c} p{font-size:clamp(16px,1.6vw,19px);color:${t.soft};text-wrap:pretty}.${c} img,.${c} video{display:block;width:100%;height:auto}.${c} .in{max-width:1080px;margin:auto;padding:clamp(24px,5vw,64px) clamp(18px,4.4vw,56px)}
.${c} .st>*+*{margin-top:14px}.${c} .two{display:grid;grid-template-columns:1fr 1fr;align-items:center}.${c} .hero img{aspect-ratio:1;object-fit:cover}.${c} .hero .st{padding:clamp(22px,4.4vw,60px)}.${c} .nm{font-size:15px;font-weight:750;color:${t.mark}}
.${c} .buy{display:flex;align-items:center;justify-content:center;width:fit-content;min-height:54px;padding:12px 30px;border:0;border-radius:13px;background:${t.buy};color:${t.onBuy}!important;font:inherit;font-size:18px;font-weight:800;text-decoration:none;cursor:pointer}.${c} .st>.buy{margin-top:22px}.${c} .cod{font-size:15px}
.${c} .buy:focus-visible,.${c} summary:focus-visible{outline:3px solid ${t.mark};outline-offset:3px}.${c} .fx{display:grid;grid-template-columns:repeat(3,1fr);background:${t.band};text-align:center}.${c} .fx span{padding:16px 8px;font-weight:750;font-size:clamp(14px,1.6vw,18px);line-height:1.45}.${c} .fx span+span{border-inline-start:1px solid ${t.line}}
.${c} .film{background:${t.deep};color:${t.onDeep}}.${c} .film p{color:${t.onDeep};opacity:.88}.${c} .film .two{gap:clamp(20px,5vw,64px)}.${c} .film video{max-height:min(76vh,600px);object-fit:contain;border-radius:16px;background:#000}
.${c} .pics{display:grid;grid-template-columns:repeat(2,1fr);gap:12px;margin-top:24px}.${c} .pics.one{grid-template-columns:1fr;max-width:560px}.${c} .pics img{aspect-ratio:1;object-fit:cover;border-radius:16px}.${c} figcaption{margin-top:8px;font-size:15px;color:${t.soft}}
.${c} ol{list-style:none;display:grid;grid-template-columns:repeat(3,1fr);gap:22px;margin-top:24px;counter-reset:s}.${c} li{counter-increment:s;border-top:2px solid ${t.line};padding-top:14px}.${c} li b{display:block;font-size:19px}.${c} li b:before{content:counter(s) ". ";color:${t.mark}}.${c} li p{margin-top:4px;font-size:16px}
.${c} .qa{border-top:1px solid ${t.line}}.${c} details{border-bottom:1px solid ${t.line}}.${c} .ask{margin-top:18px}.${c} summary{cursor:pointer;font-weight:750;font-size:17px;padding:16px 0;min-height:48px}.${c} details p{padding-bottom:18px}
.${c} .end{background:${t.deep};color:${t.onDeep};text-align:center;scroll-margin-top:84px}.${c} .end p{color:${t.onDeep};opacity:.88}
@media(max-width:680px){.${c} .two,.${c} ol{grid-template-columns:1fr}.${c} .hero img{max-height:62vh}.${c} .buy{width:100%}.${c} ol{gap:16px}.${c} .film .in{padding-inline:0;padding-top:0}.${c} .film video{border-radius:0;max-height:none}.${c} .film .st{padding:0 18px}}
@media(prefers-reduced-motion:no-preference){.${c} .buy{transition:filter .15s}.${c} .buy:hover{filter:brightness(1.12)}}`.replace(/\n/g, "");

/** To the first thing they have to choose or fill in the order form; without it, to the end of this part, which it follows. */
const go = (c: string) => `event.preventDefault();var t=[].slice.call(document.querySelectorAll('#product-id h3')).find(function(h){return h.textContent.trim()==='اختر العرض المناسب'})||(document.querySelector('#product-id .form_checkout_btn')||{closest:function(){}}).closest('form')||document.getElementById('${c}-order');window.scrollTo({top:window.scrollY+t.getBoundingClientRect().top-88,behavior:'smooth'})`;

export interface Media { main: Shot | null; pics: Shot[]; film: Shot | null }
/** An iPhone's .mov does not play on most Androids: it can be an ad, not the page's video. */
const plays = (s: Shot) => !/\.mov(?:$|[?#])/i.test(s.hosted || s.path || s.src);
/** The first picture is the main one, the next two are the scene's; the first video that plays everywhere is the one shown. */
/** The other designs have room for more of the pictures. */
const ROOM: Record<string, number> = { story: 6, tiles: 6, catalog: 6, soft: 5, bold: 5, afish: 5, luxe: 4, window: 5 };
export const mediaFor = (l: Pick<Launch, "shots" | "theme">): Media => { const p = picked(l, "photo"); return { main: p[0] || null, pics: p.slice(1, 1 + (ROOM[l.theme || ""] || 2)), film: picked(l, "video").find(plays) || null }; };
const srcOf = (s: Shot, hosted: boolean) => hosted ? s.hosted || "" : s.src;
export const PAY = { q: "الدفع والشحن إزاي؟", a: { she: "الدفع عند الاستلام. اختاري المحافظة في الفورم عشان يظهر الشحن والإجمالي.", he: "الدفع عند الاستلام. اختار المحافظة في الفورم عشان يظهر الشحن والإجمالي." } };

/** The page's own part. `hosted`: with the store's links to the pictures, as it goes up; else with ours, to look at here. */
export function pageHtml(l: Pick<Launch, "code" | "look" | "voice" | "shots" | "theme">, p: PageText, hosted = false): string {
    if (l.theme && l.theme !== "calm") return dressed(l, l.theme, p, hosted);
    const c = scopeOf(l.code), m = mediaFor(l), alt = esc(p.title), buy = (say: string) => `<a class="buy" href="#${c}-order" onclick="${go(c)}">${esc(say)}</a>`;
    const picture = (s: Shot, first: boolean, what: string) => `<img src="${esc(srcOf(s, hosted))}" alt="${what}" width="1000" height="1000" ${first ? "fetchpriority=\"high\"" : "loading=\"lazy\""}>`;
    const film = m.film && `<div class="film"><div class="in"><div class="two"><video controls playsinline preload="metadata" aria-label="فيديو ${alt}" src="${esc(srcOf(m.film, hosted))}#t=0.6"></video><div class="st"><h3>${esc(p.demo.title)}</h3><p>${lines(p.demo.text)}</p></div></div></div></div>`;
    return `<style>${css(c, TINTS[l.look])}</style><section class="${c}" dir="rtl" lang="ar" aria-label="${alt}">`
        + `<div class="two hero">${m.main ? picture(m.main, true, alt) : ""}<div class="st"><p class="nm">${esc(p.label)}</p><h2>${esc(p.hook)}</h2><p>${lines(p.lead)}</p>${buy(p.cta)}<p class="cod">الدفع عند الاستلام</p></div></div>`
        + `<div class="fx">${p.facts.map(f => `<span>${esc(f)}</span>`).join("")}</div>`
        + (film || "")
        + `<div class="in"><h3>${esc(p.scene.title)}</h3><p style="margin-top:12px">${lines(p.scene.text)}</p>${m.pics.length ? `<div class="pics${m.pics.length === 1 ? " one" : ""}">${m.pics.map((s, i) => `<figure>${picture(s, false, esc(p.captions[i] || p.title))}${p.captions[i]?.trim() ? `<figcaption>${esc(p.captions[i])}</figcaption>` : ""}</figure>`).join("")}</div>` : ""}</div>`
        + (p.steps.length === 3 ? `<div class="in" style="padding-top:0"><h3>إزاي بيتستخدم</h3><ol>${p.steps.map(s => `<li><b style="display:inline">${esc(s.b)}</b><p>${esc(s.text)}</p></li>`).join("")}</ol></div>` : "")
        + `<div class="in" style="padding-top:0"><h3>${l.voice === "she" ? "قبل ما تطلبي" : "قبل ما تطلب"}</h3><div class="ask qa">${[...p.faq, { q: PAY.q, a: PAY.a[l.voice] }].map(x => `<details><summary>${esc(x.q)}</summary><p>${lines(x.a)}</p></details>`).join("")}</div></div>`
        + `<div class="in end st" id="${c}-order"><h3>${esc(p.order.title)}</h3><p>${lines(p.order.text)}</p></div></section>`;
}

/** In one of the other designs (designs.ts): the same words, pictures, button and questions. */
function dressed(l: Pick<Launch, "code" | "look" | "voice" | "shots" | "theme">, theme: Exclude<Theme, "calm">, p: PageText, hosted: boolean): string {
    const c = scopeOf(l.code), m = mediaFor(l), alt = esc(p.title), t = TINTS[l.look], d = DESIGNS[theme];
    const img = (s: Shot, what = alt, first = false) => `<img src="${esc(srcOf(s, hosted))}" alt="${what || alt}" width="1000" height="1000" ${first ? "fetchpriority=\"high\"" : "loading=\"lazy\""}>`;
    const faq = [...p.faq, { q: PAY.q, a: PAY.a[l.voice] }].map(x => `<details><summary>${esc(x.q)}</summary><p>${lines(x.a)}</p></details>`).join("");
    return `<style>${styleOf(d, t, c)}</style><section class="${c}" dir="rtl" lang="ar" aria-label="${alt}">${d.body({ t, p, main: m.main, pics: m.pics, film: m.film, she: l.voice === "she", alt, esc, lines, img, faq, srcOf: s => srcOf(s, hosted), cap: i => esc(p.captions[i] || ""), order: `${c}-order`, buy: say => `<a class="buy" href="#${c}-order" onclick="${go(c)}">${esc(say || p.cta)}</a>` })}</section>`;
}

/** The page as a phone shows it, to look at before it goes up: the store's own form is drawn by the store, so its place is marked. */
export function previewDoc(l: Pick<Launch, "code" | "look" | "voice" | "shots" | "theme" | "price">, p: PageText, bare = false): string {
    return `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:${bare ? 0 : 10}px;background:#fff;font-family:Cairo,"Segoe UI",Tahoma,sans-serif}.f{margin-top:12px;border:1px dashed #b9ada0;border-radius:16px;padding:18px;color:#5d4a3c;line-height:1.9;font-size:15px}.f b{display:block;font-size:20px;color:#2e241b}</style>${pageHtml(l, p)}${bare ? "" : `<div class="f"><b>${esc(p.title)}</b>${l.price ? `${l.price} جنيه<br>` : ""}هنا فورم الطلب بتاع الستور، في نفس الصفحة: الاسم، والموبايل، والمحافظة، والعنوان.</div>`}</html>`;
}
/** What the store shows as the product's own description, under its name. */
export const aboutHtml = (p: PageText) => `<p>${lines(p.about)}</p>`;
export const metaOf = (p: PageText) => `${p.meta.trim().replace(/[.،\s]+$/, "")}. الدفع عند الاستلام.`;
