import { FileText, ImageOff, Loader2, Mic, Play } from "lucide-react";
import { useState } from "react";
import type { AttachmentDTO } from "@qza/shared";
import { cn, formatBytes } from "@/lib/utils";

/** Mã emoticon văn bản của Zalo ("/-strong"...) -> emoji để dễ xem */
const ZALO_EMOTICON: Record<string, string> = {
  "/-heart": "❤️",
  "/-strong": "👍",
  "/-weak": "👎",
  "/-li": "⚡",
  "/-rose": "🌹",
  "/-break": "💔",
  "/-shit": "💩",
  "/-fade": "🥀",
  "/-bd": "🎂",
  "/-bome": "💣",
  "/-ok": "👌",
  "/-v": "✌️",
  "/-thanks": "🙏",
  "/-punch": "👊",
  "/-share": "🔗",
  "/-no": "🙅",
  "/-bad": "👎",
  "/-loveu": "🤟",
  "/-beer": "🍺",
  "/-flag": "🚩",
};
const EMOTICON_RE = /\/-(heart|strong|weak|li|rose|break|shit|fade|bd|bome|ok|v|thanks|punch|share|no|bad|loveu|beer|flag)\b/g;
export const renderZaloText = (text: string) => text.replace(EMOTICON_RE, (m) => ZALO_EMOTICON[m] ?? m);

function SafeImg({ src, alt, className }: { src: string; alt: string; className?: string }) {
  const [err, setErr] = useState(false);
  if (err)
    return (
      <span className="flex items-center gap-1.5 rounded-md bg-black/10 p-2 text-xs">
        <ImageOff className="size-4" /> Không tải được ảnh
      </span>
    );
  return <img src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setErr(true)} className={className} />;
}

function FileLink({ a, label }: { a: AttachmentDTO; label?: string }) {
  return (
    <a href={a.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-md bg-black/10 p-2 text-xs">
      <FileText className="size-4 shrink-0" />
      <span className="truncate">{label ?? (a.name || a.kind)}</span>
      {a.size ? <span className="shrink-0 opacity-70">· {formatBytes(a.size)}</span> : null}
    </a>
  );
}

/** Hiển thị đính kèm theo loại: ảnh, sticker, GIF, video, ghi âm, link, file (ảnh/video gửi dạng file => ảnh xem trước) */
export function MediaAttachment({ a }: { a: AttachmentDTO }) {
  switch (a.kind) {
    case "sticker":
      return a.url ? <SafeImg src={a.url} alt="sticker" className="mb-1 size-28 object-contain" /> : <span className="text-xs opacity-70">[Sticker]</span>;
    case "image":
      return a.url || a.thumbUrl ? (
        <a href={a.url || a.thumbUrl} target="_blank" rel="noreferrer" className="block">
          <SafeImg src={a.url || a.thumbUrl!} alt="ảnh" className="mb-1 max-h-72 max-w-full rounded-lg object-contain" />
        </a>
      ) : (
        <span className="text-xs opacity-70">[Hình ảnh]</span>
      );
    case "video":
      return a.url ? (
        <video controls preload="none" poster={a.thumbUrl} src={a.url} className="mb-1 max-h-80 max-w-full rounded-lg bg-black" />
      ) : a.thumbUrl ? (
        <SafeImg src={a.thumbUrl} alt="video" className="mb-1 max-h-72 rounded-lg" />
      ) : (
        <span className="text-xs opacity-70">[Video]</span>
      );
    case "voice":
      return a.url ? (
        <span className="mb-1 flex items-center gap-2">
          <Mic className="size-4 shrink-0 opacity-70" />
          <audio controls preload="none" src={a.url} className="h-9 max-w-64" />
        </span>
      ) : (
        <span className="text-xs opacity-70">[Ghi âm]</span>
      );
    case "link":
      return a.thumbUrl ? (
        <a href={a.url} target="_blank" rel="noreferrer" className="mb-1 block">
          <SafeImg src={a.thumbUrl} alt="link" className="max-h-40 rounded-lg" />
        </a>
      ) : null;
    case "file": {
      const p = a.preview;
      if (!p) return <FileLink a={a} />;
      if (p.status === "pending")
        return (
          <span className="mb-1 flex items-center gap-2 rounded-md bg-black/10 p-2 text-xs">
            <Loader2 className="size-4 animate-spin" /> Đang chuyển {p.from === "video" ? "video" : "ảnh"} thành ảnh xem trước…
          </span>
        );
      if (p.status === "ready" && p.url)
        return (
          <span className="mb-1 block space-y-1">
            <span className="relative block w-fit">
              <a href={p.url} target="_blank" rel="noreferrer">
                <SafeImg src={p.url} alt={a.name ?? "xem trước"} className="max-h-72 max-w-full rounded-lg object-contain" />
              </a>
              {p.from === "video" && (
                <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <span className="rounded-full bg-black/55 p-2.5 text-white">
                    <Play className="size-5" />
                  </span>
                </span>
              )}
            </span>
            <FileLink a={a} label={`${p.from === "video" ? "Video" : "Ảnh"} gốc: ${a.name ?? "tải về"}`} />
          </span>
        );
      return (
        <span className={cn("mb-1 block space-y-1")}>
          <FileLink a={a} />
          <span className="block text-[10px] opacity-70">Không tạo được ảnh xem trước{p.error ? `: ${p.error}` : ""}</span>
        </span>
      );
    }
    default:
      return a.url ? <FileLink a={a} /> : null;
  }
}
