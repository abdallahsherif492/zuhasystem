"use client";

import { useState } from "react";
import { Play } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { mediaUrl } from "@/lib/requests/media";
import type { RequestMedia } from "@/lib/requests/shared";
import { cn } from "@/lib/utils";

/** A request's pictures and videos as thumbnails; one opens large. */
export function MediaStrip({ media, businessId, signed, size = 72 }: { media: RequestMedia[]; businessId: string; signed: Map<string, string>; size?: number }) {
    const [open, setOpen] = useState<RequestMedia | null>(null);
    if (!media.length) return null;
    const big = open ? mediaUrl(open, businessId, signed) : null;
    return (
        <>
            <div className="flex flex-wrap gap-2">
                {media.map((m, i) => {
                    const url = mediaUrl(m, businessId, signed);
                    return (
                        <button key={m.path || m.wa_media_id || i} type="button" onClick={() => setOpen(m)}
                            style={{ width: size, height: size }}
                            className="relative shrink-0 overflow-hidden rounded-lg border bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            aria-label={m.type === "video" ? "افتح الفيديو" : "افتح الصورة"}>
                            {url && m.type === "image" && /* eslint-disable-next-line @next/next/no-img-element */
                                <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" />}
                            {url && m.type === "video" && <video src={`${url}#t=0.5`} preload="metadata" muted playsInline className="h-full w-full object-cover" />}
                            {m.type === "video" && (
                                <span className="absolute inset-0 flex items-center justify-center bg-black/25">
                                    <Play className="h-6 w-6 fill-white text-white" />
                                </span>
                            )}
                            {m.wa_media_id && <span className="absolute bottom-0 inset-x-0 bg-[#25d366]/90 text-center text-[9px] font-bold text-white">واتساب</span>}
                        </button>
                    );
                })}
            </div>
            <Dialog open={!!open} onOpenChange={o => !o && setOpen(null)}>
                <DialogContent className="max-w-3xl p-2">
                    <DialogTitle className="sr-only">{open?.type === "video" ? "فيديو" : "صورة"}</DialogTitle>
                    {big && open?.type === "image" && /* eslint-disable-next-line @next/next/no-img-element */
                        <img src={big} alt="" className="max-h-[80dvh] w-full rounded-md object-contain" />}
                    {big && open?.type === "video" && <video src={big} controls autoPlay playsInline className={cn("max-h-[80dvh] w-full rounded-md bg-black")} />}
                    {!big && <p className="p-6 text-center text-sm text-muted-foreground">الملف ده مش متاح دلوقتي (ممكن يكون اتمسح).</p>}
                </DialogContent>
            </Dialog>
        </>
    );
}
