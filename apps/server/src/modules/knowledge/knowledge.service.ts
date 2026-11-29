import { LRUCache } from "lru-cache";
import { Types } from "mongoose";
import { KnowledgeChunk, KnowledgeDocument } from "../../database/models.js";
import { badRequest, notFound } from "../../utils/errors.js";
import { chunkText, normalizeVi } from "../../utils/text.js";

export type SourceType = "text" | "txt" | "markdown" | "pdf" | "json" | "faq";

export interface DocInput {
  title: string;
  category?: string;
  sourceType?: SourceType;
  content: string;
  personaIds?: string[];
  tags?: string[];
  enabled?: boolean;
}

const searchCache = new LRUCache<string, KbHit[]>({ max: 200, ttl: 5 * 60_000 });

export interface KbHit {
  chunkId: string;
  documentId: string;
  title: string;
  category: string;
  text: string;
  score: number;
}

/** Trích văn bản từ file upload (TXT, MD, JSON/FAQ, PDF có lớp text) */
export async function extractText(buf: Buffer, filename: string): Promise<{ text: string; sourceType: SourceType }> {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  if (ext === "pdf") {
    const { extractText: pdfText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    const { text } = await pdfText(pdf, { mergePages: true });
    const t = (Array.isArray(text) ? text.join("\n") : text).trim();
    if (!t) throw badRequest("PDF không có lớp văn bản (có thể là ảnh scan) – không trích xuất được");
    return { text: t, sourceType: "pdf" };
  }
  const raw = buf.toString("utf8").replace(/^﻿/, "");
  if (ext === "json") {
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      throw badRequest("JSON không hợp lệ");
    }
    return jsonToText(data);
  }
  if (ext === "md" || ext === "markdown") return { text: raw, sourceType: "markdown" };
  if (ext === "txt" || ext === "csv") return { text: raw, sourceType: "txt" };
  throw badRequest("Định dạng không hỗ trợ. Hỗ trợ: .txt .md .json .pdf .csv");
}

/** FAQ dạng [{q|question, a|answer}] được chuyển thành cặp Hỏi/Đáp, JSON khác được làm phẳng */
export function jsonToText(data: unknown): { text: string; sourceType: SourceType } {
  if (Array.isArray(data) && data.every((x) => x && typeof x === "object" && ("q" in x || "question" in x))) {
    const text = data
      .map((x: Record<string, unknown>) => `Hỏi: ${String(x.q ?? x.question ?? "")}\nĐáp: ${String(x.a ?? x.answer ?? "")}`)
      .join("\n\n");
    return { text, sourceType: "faq" };
  }
  const lines: string[] = [];
  const walk = (v: unknown, prefix: string) => {
    if (v === null || v === undefined) return;
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${prefix}[${i + 1}]`));
    else if (typeof v === "object") {
      if (prefix) lines.push("");
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, prefix ? `${prefix}.${k}` : k);
    } else lines.push(`${prefix}: ${String(v)}`);
  };
  walk(data, "");
  return { text: lines.join("\n").trim(), sourceType: "json" };
}

async function writeChunks(docId: Types.ObjectId, content: string, category: string, personaIds: Types.ObjectId[], enabled: boolean) {
  await KnowledgeChunk.deleteMany({ documentId: docId });
  const chunks = chunkText(content);
  if (chunks.length) {
    await KnowledgeChunk.insertMany(
      chunks.map((text, index) => ({ documentId: docId, index, text, searchText: normalizeVi(text), category, personaIds, enabled })),
    );
  }
  return chunks.length;
}

export async function createDocument(input: DocInput) {
  if (!input.content.trim()) throw badRequest("Nội dung trống");
  const personaIds = (input.personaIds ?? []).map((id) => new Types.ObjectId(id));
  const doc = await KnowledgeDocument.create({
    title: input.title,
    category: input.category || "general",
    sourceType: input.sourceType ?? "text",
    content: input.content,
    personaIds,
    tags: input.tags ?? [],
    enabled: input.enabled ?? true,
    charCount: input.content.length,
  });
  doc.chunkCount = await writeChunks(doc._id, input.content, doc.category, personaIds, doc.enabled);
  await doc.save();
  searchCache.clear();
  return doc;
}

export async function updateDocument(id: string, input: Partial<DocInput>) {
  const doc = await KnowledgeDocument.findById(id).select("+content");
  if (!doc) throw notFound();
  if (input.title !== undefined) doc.title = input.title;
  if (input.category !== undefined) doc.category = input.category || "general";
  if (input.tags !== undefined) doc.tags = input.tags;
  if (input.enabled !== undefined) doc.enabled = input.enabled;
  if (input.personaIds !== undefined) doc.personaIds = input.personaIds.map((x) => new Types.ObjectId(x));
  if (input.content !== undefined) {
    doc.content = input.content;
    doc.charCount = input.content.length;
  }
  doc.chunkCount = await writeChunks(doc._id, doc.content, doc.category, doc.personaIds as Types.ObjectId[], doc.enabled);
  await doc.save();
  searchCache.clear();
  return doc;
}

export async function deleteDocument(id: string) {
  const doc = await KnowledgeDocument.findByIdAndDelete(id);
  if (!doc) throw notFound();
  await KnowledgeChunk.deleteMany({ documentId: doc._id });
  searchCache.clear();
}

export interface SearchScope {
  personaId?: string | null;
  categories?: string[];
  documentIds?: string[];
}

/** Truy xuất nhẹ bằng MongoDB text index trên văn bản không dấu */
export async function searchKnowledge(query: string, scope: SearchScope = {}, limit = 4): Promise<KbHit[]> {
  const q = normalizeVi(query).replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 300);
  if (q.length < 2) return [];
  const key = JSON.stringify([q, scope, limit]);
  const hit = searchCache.get(key);
  if (hit) return hit;

  const filter: Record<string, unknown> = { $text: { $search: q }, enabled: true };
  const and: Record<string, unknown>[] = [];
  if (scope.personaId) {
    and.push({ $or: [{ personaIds: { $size: 0 } }, { personaIds: new Types.ObjectId(scope.personaId) }] });
  } else {
    and.push({ personaIds: { $size: 0 } });
  }
  const cats = scope.categories?.filter(Boolean) ?? [];
  const docIds = scope.documentIds?.filter(Boolean) ?? [];
  if (cats.length || docIds.length) {
    and.push({ $or: [...(cats.length ? [{ category: { $in: cats } }] : []), ...(docIds.length ? [{ documentId: { $in: docIds.map((d) => new Types.ObjectId(d)) } }] : [])] });
  }
  if (and.length) filter.$and = and;

  const rows = await KnowledgeChunk.find(filter, { score: { $meta: "textScore" }, text: 1, documentId: 1, category: 1 })
    .sort({ score: { $meta: "textScore" } })
    .limit(limit)
    .lean<{ _id: Types.ObjectId; documentId: Types.ObjectId; text: string; category?: string; score: number }[]>();
  const titles = new Map(
    (await KnowledgeDocument.find({ _id: { $in: rows.map((r) => r.documentId) } }).select("title").lean()).map((d) => [String(d._id), d.title]),
  );
  const out = rows.map((r) => ({
    chunkId: String(r._id),
    documentId: String(r.documentId),
    title: titles.get(String(r.documentId)) ?? "",
    category: r.category ?? "",
    text: r.text,
    score: r.score,
  }));
  searchCache.set(key, out);
  return out;
}
