import path from "node:path";
import { Router, type Request, type Response } from "express";
import { notFound } from "../../utils/errors.js";
import { param } from "../../middleware/validate.js";
import { MEDIA_DIR, MEDIA_NAME } from "./media.service.js";

/** Ảnh xem trước (yêu cầu đăng nhập – mount sau requireAuth) */
export const mediaRouter = Router();

mediaRouter.get("/:name", (req: Request, res: Response) => {
  const name = param(req, "name");
  if (!MEDIA_NAME.test(name)) throw notFound();
  res.setHeader("Cache-Control", "private, max-age=604800, immutable");
  res.sendFile(path.join(MEDIA_DIR, name), { dotfiles: "deny" }, (err) => {
    if (err && !res.headersSent) res.status(404).json({ error: { code: "NOT_FOUND", message: "Không tìm thấy ảnh" } });
  });
});
