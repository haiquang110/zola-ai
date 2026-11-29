import fs from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { Router, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import { env } from "../../config/env.js";
import { ZaloAccount } from "../../database/models.js";
import { objectId, param, validate } from "../../middleware/validate.js";
import { badRequest, errMsg, forbidden, HttpError, notFound } from "../../utils/errors.js";
import { expectManualSend } from "../chat/chat.service.js";
import { audit } from "../system/audit.js";
import { zcaCapabilities } from "../guardian/zca.capabilities.js";
import { zaloManager } from "./zalo.manager.js";
import { coerceArgs, TOOLKIT, TOOLKIT_EXCLUDED, toolkitByName } from "./zca.toolkit.js";

/** Zalo Toolkit – /api/zalo-toolkit: gọi các API zca-js qua form tự sinh trên Dashboard */
export const toolkitRouter = Router();

const upload = multer({
  storage: multer.diskStorage({
    destination: path.join(env.storageDir, "tmp"),
    filename: (_req, file, cb) => cb(null, `tk-${randomBytes(8).toString("hex")}${path.extname(file.originalname).slice(0, 10).toLowerCase()}`),
  }),
  limits: { fileSize: 25 * 1024 * 1024, files: 5 },
});

/** Không ghi các giá trị nhạy cảm vào nhật ký */
const SENSITIVE = /^(numAccBank|nameAccBank|pin|phone|phones|phoneNumber)$/;

toolkitRouter.get("/apis", async (_req: Request, res: Response) => {
  const caps = await zcaCapabilities();
  res.json({
    version: caps.version,
    total: caps.total,
    items: TOOLKIT.map(({ run: _run, ...rest }) => rest),
    excluded: Object.entries(TOOLKIT_EXCLUDED).map(([api, reason]) => ({ api, reason })),
    /** API có giao diện riêng (chat, Guardian, tài khoản...) */
    dedicated: caps.used.filter((u) => !toolkitByName.has(u.api)),
  });
});

toolkitRouter.post(
  "/:accountId/:name",
  upload.array("files", 5),
  validate({ params: z.object({ accountId: objectId, name: z.string().regex(/^[a-zA-Z]{2,40}$/) }) }),
  async (req: Request, res: Response) => {
    const files = ((req.files as Express.Multer.File[] | undefined) ?? []).map((f) => f.path);
    try {
      const def = toolkitByName.get(param(req, "name"));
      if (!def) throw notFound("API không có trong Zalo Toolkit");
      if (def.level !== "read" && req.user?.role !== "admin") throw forbidden("Thao tác thay đổi dữ liệu chỉ dành cho quản trị viên");
      const accountId = param(req, "accountId");
      if (!(await ZaloAccount.exists({ _id: accountId }))) throw notFound("Không tìm thấy tài khoản Zalo");
      // multipart: args là chuỗi JSON; JSON body: args là object
      const body = req.body as { args?: unknown; confirm?: string };
      let raw: Record<string, unknown> = {};
      try {
        raw = typeof body.args === "string" ? (JSON.parse(body.args) as Record<string, unknown>) : ((body.args as Record<string, unknown>) ?? {});
      } catch {
        throw badRequest("Tham số không hợp lệ");
      }
      if (def.level === "danger" && body.confirm !== def.name) throw badRequest(`Thao tác nguy hiểm: nhập đúng "${def.name}" để xác nhận`);
      let args;
      try {
        args = coerceArgs(def, raw);
      } catch (e) {
        throw badRequest(errMsg(e));
      }
      if (def.fields.some((f) => f.kind === "file" && f.required) && !files.length) throw badRequest("Cần chọn file");
      args.files = files;
      const session = zaloManager.get(accountId);
      const api = session.requireApi();
      if (def.threadKey && args[def.threadKey]) expectManualSend(accountId, String(args[def.threadKey]));
      const started = Date.now();
      let result: unknown;
      try {
        result = await def.run(api, args);
      } catch (e) {
        throw new HttpError(502, `Zalo trả lỗi: ${errMsg(e)}`, "ZALO_ERROR");
      }
      if (def.level !== "read") {
        const safe = Object.fromEntries(Object.entries(args).filter(([k]) => k !== "files").map(([k, v]) => [k, SENSITIVE.test(k) ? "***" : v]));
        await audit(req, `zalo.toolkit.${def.name}`, accountId, safe);
      }
      // giới hạn kích thước phản hồi
      let json = JSON.stringify(result ?? null);
      const truncated = json.length > 300_000;
      if (truncated) json = JSON.stringify(json.slice(0, 300_000));
      res.json({ ok: true, ms: Date.now() - started, truncated, result: JSON.parse(json) as unknown });
    } finally {
      await Promise.all(files.map((f) => fs.rm(f, { force: true }).catch(() => undefined)));
    }
  },
);
