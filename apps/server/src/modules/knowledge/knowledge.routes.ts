import { Router, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import { KnowledgeChunk, KnowledgeDocument } from "../../database/models.js";
import { idParams, objectId, param, validate } from "../../middleware/validate.js";
import { badRequest, notFound } from "../../utils/errors.js";
import { escapeRegex } from "../../utils/text.js";
import { audit } from "../system/audit.js";
import { createDocument, deleteDocument, extractText, jsonToText, searchKnowledge, updateDocument } from "./knowledge.service.js";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } });

const docBody = z.object({
  title: z.string().min(1).max(200),
  category: z.string().max(64).default("general"),
  sourceType: z.enum(["text", "txt", "markdown", "pdf", "json", "faq"]).default("text"),
  content: z.string().min(1).max(2_000_000),
  personaIds: z.array(objectId).max(50).default([]),
  tags: z.array(z.string().max(32)).max(30).default([]),
  enabled: z.boolean().default(true),
});

export const knowledgeRouter = Router();

knowledgeRouter.get(
  "/",
  validate({ query: z.object({ q: z.string().max(100).optional(), category: z.string().max(64).optional() }) }),
  async (req: Request, res: Response) => {
    const q = req.query as { q?: string; category?: string };
    const f: Record<string, unknown> = {};
    if (q.category) f.category = q.category;
    if (q.q) f.title = { $regex: escapeRegex(q.q), $options: "i" };
    const docs = await KnowledgeDocument.find(f).sort({ updatedAt: -1 }).limit(500).lean();
    res.json({ items: docs.map((d) => ({ ...d, id: String(d._id), _id: undefined, personaIds: d.personaIds.map(String) })) });
  },
);

knowledgeRouter.get("/categories", async (_req, res) => {
  res.json({ items: (await KnowledgeDocument.distinct("category")).sort() });
});

knowledgeRouter.get(
  "/search",
  validate({ query: z.object({ q: z.string().min(1).max(300), personaId: objectId.optional() }) }),
  async (req: Request, res: Response) => {
    const q = req.query as { q: string; personaId?: string };
    res.json({ items: await searchKnowledge(q.q, { personaId: q.personaId ?? null }, 8) });
  },
);

knowledgeRouter.get("/:id", validate({ params: idParams }), async (req: Request, res: Response) => {
  const d = await KnowledgeDocument.findById(param(req)).select("+content").lean();
  if (!d) throw notFound();
  const chunks = await KnowledgeChunk.find({ documentId: d._id }).sort({ index: 1 }).select("index text").lean();
  res.json({ ...d, id: String(d._id), _id: undefined, personaIds: d.personaIds.map(String), chunks: chunks.map((c) => ({ index: c.index, text: c.text })) });
});

knowledgeRouter.post("/", validate({ body: docBody }), async (req: Request, res: Response) => {
  const b = req.body as z.infer<typeof docBody>;
  // FAQ/JSON nhập dạng văn bản JSON
  let content = b.content;
  let sourceType = b.sourceType;
  if (b.sourceType === "json" || b.sourceType === "faq") {
    try {
      const r = jsonToText(JSON.parse(b.content));
      content = r.text;
      sourceType = r.sourceType;
    } catch {
      throw badRequest("Nội dung JSON không hợp lệ");
    }
  }
  const d = await createDocument({ ...b, content, sourceType });
  await audit(req, "knowledge.create", String(d._id), { title: b.title });
  res.status(201).json({ id: String(d._id), chunkCount: d.chunkCount });
});

knowledgeRouter.post("/upload", upload.single("file"), async (req: Request, res: Response) => {
  const file = req.file;
  if (!file) throw badRequest("Chưa chọn tệp");
  const meta = z
    .object({
      title: z.string().max(200).optional(),
      category: z.string().max(64).optional(),
      personaIds: z.string().optional(),
    })
    .parse(req.body ?? {});
  const filename = Buffer.from(file.originalname, "latin1").toString("utf8");
  const { text, sourceType } = await extractText(file.buffer, filename);
  const personaIds = meta.personaIds ? meta.personaIds.split(",").filter((x) => /^[a-f0-9]{24}$/i.test(x)) : [];
  const d = await createDocument({ title: meta.title || filename, category: meta.category || "general", sourceType, content: text, personaIds });
  await audit(req, "knowledge.upload", String(d._id), { filename, size: file.size });
  res.status(201).json({ id: String(d._id), chunkCount: d.chunkCount, chars: text.length });
});

knowledgeRouter.patch("/:id", validate({ params: idParams, body: docBody.partial() }), async (req: Request, res: Response) => {
  const d = await updateDocument(param(req), req.body as Partial<z.infer<typeof docBody>>);
  await audit(req, "knowledge.update", param(req));
  res.json({ ok: true, chunkCount: d.chunkCount });
});

knowledgeRouter.delete("/:id", validate({ params: idParams }), async (req: Request, res: Response) => {
  await deleteDocument(param(req));
  await audit(req, "knowledge.delete", param(req));
  res.json({ ok: true });
});
