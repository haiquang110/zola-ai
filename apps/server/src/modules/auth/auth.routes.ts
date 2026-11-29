import { Router, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { ROLES } from "@qza/shared";
import { env } from "../../config/env.js";
import { Admin } from "../../database/models.js";
import { AUTH_COOKIE, adminOnly, requireAuth, signToken } from "../../middleware/auth.js";
import { idParams, param, validate } from "../../middleware/validate.js";
import { badRequest, conflict, forbidden, notFound, unauthorized } from "../../utils/errors.js";
import { audit } from "../system/audit.js";

const passwordSchema = z
  .string()
  .min(10, "Mật khẩu tối thiểu 10 ký tự")
  .max(128)
  .refine((p) => /[a-zA-Z]/.test(p) && /\d/.test(p), "Mật khẩu phải có cả chữ và số");
const usernameSchema = z
  .string()
  .min(3)
  .max(32)
  .regex(/^[a-zA-Z0-9_.-]+$/, "Tên đăng nhập chỉ gồm chữ, số, _ . -");

const loginLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: { code: "RATE_LIMIT", message: "Đăng nhập sai quá nhiều lần, thử lại sau 15 phút" } },
});

const isLoopback = (ip: string | undefined) => !!ip && ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(ip);

function setSessionCookie(res: Response, token: string) {
  res.cookie(AUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: "strict",
    secure: env.COOKIE_SECURE,
    maxAge: env.JWT_EXPIRES_HOURS * 3600_000,
    path: "/",
  });
}

export const authRouter = Router();

authRouter.get("/setup-status", async (_req, res) => {
  const count = await Admin.estimatedDocumentCount();
  res.json({ needsSetup: count === 0 });
});

/** Tạo quản trị viên đầu tiên – chỉ khi chưa có admin nào và chỉ từ localhost */
authRouter.post(
  "/setup",
  loginLimiter,
  validate({ body: z.object({ username: usernameSchema, password: passwordSchema, displayName: z.string().max(64).optional() }) }),
  async (req: Request, res: Response) => {
    if (!isLoopback(req.ip)) throw forbidden("Chỉ được khởi tạo quản trị viên từ máy chủ (localhost)");
    if ((await Admin.countDocuments()) > 0) throw conflict("Hệ thống đã có quản trị viên");
    const { username, password, displayName } = req.body as { username: string; password: string; displayName?: string };
    const admin = await Admin.create({
      username,
      displayName: displayName ?? username,
      passwordHash: await bcrypt.hash(password, 12),
      role: "admin",
    });
    const user = { id: String(admin._id), username: admin.username, role: "admin" as const, tokenVersion: 0 };
    setSessionCookie(res, signToken(user));
    req.user = user;
    await audit(req, "auth.setup", admin.username);
    res.status(201).json({ user: { id: user.id, username: user.username, role: user.role, displayName: admin.displayName } });
  },
);

authRouter.post(
  "/login",
  loginLimiter,
  validate({ body: z.object({ username: z.string().min(1).max(64), password: z.string().min(1).max(128) }) }),
  async (req: Request, res: Response) => {
    const { username, password } = req.body as { username: string; password: string };
    const admin = await Admin.findOne({ username: username.toLowerCase() }).select("+passwordHash");
    // so sánh hash giả khi không có user để tránh timing attack
    const ok = await bcrypt.compare(password, admin?.passwordHash ?? "$2b$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinva");
    if (!admin || !ok || admin.disabled) {
      await audit(req, "auth.login_failed", username);
      throw unauthorized("Sai tên đăng nhập hoặc mật khẩu");
    }
    admin.lastLoginAt = new Date();
    await admin.save();
    const user = { id: String(admin._id), username: admin.username, role: admin.role, tokenVersion: admin.tokenVersion };
    setSessionCookie(res, signToken(user));
    req.user = { id: user.id, username: user.username, role: user.role };
    await audit(req, "auth.login", admin.username);
    res.json({ user: { id: user.id, username: user.username, role: user.role, displayName: admin.displayName } });
  },
);

authRouter.post("/logout", (_req, res) => {
  res.clearCookie(AUTH_COOKIE, { path: "/" });
  res.json({ ok: true });
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const admin = await Admin.findById(req.user!.id).lean();
  if (!admin) throw unauthorized();
  res.json({ user: { id: String(admin._id), username: admin.username, role: admin.role, displayName: admin.displayName } });
});

authRouter.post(
  "/change-password",
  requireAuth,
  validate({ body: z.object({ currentPassword: z.string().min(1), newPassword: passwordSchema }) }),
  async (req: Request, res: Response) => {
    const { currentPassword, newPassword } = req.body as { currentPassword: string; newPassword: string };
    const admin = await Admin.findById(req.user!.id).select("+passwordHash");
    if (!admin || !(await bcrypt.compare(currentPassword, admin.passwordHash))) throw badRequest("Mật khẩu hiện tại không đúng");
    admin.passwordHash = await bcrypt.hash(newPassword, 12);
    admin.tokenVersion += 1; // thu hồi mọi phiên cũ
    await admin.save();
    setSessionCookie(res, signToken({ id: String(admin._id), username: admin.username, role: admin.role, tokenVersion: admin.tokenVersion }));
    await audit(req, "auth.change_password", admin.username);
    res.json({ ok: true });
  },
);

// ------- Quản lý người dùng Dashboard (RBAC) -------
export const adminsRouter = Router();
adminsRouter.use(requireAuth, adminOnly);

adminsRouter.get("/", async (_req, res) => {
  const list = await Admin.find().sort({ createdAt: 1 }).lean();
  res.json({
    items: list.map((a) => ({
      id: String(a._id),
      username: a.username,
      displayName: a.displayName,
      role: a.role,
      disabled: a.disabled,
      lastLoginAt: a.lastLoginAt,
    })),
  });
});

adminsRouter.post(
  "/",
  validate({
    body: z.object({ username: usernameSchema, password: passwordSchema, displayName: z.string().max(64).optional(), role: z.enum(ROLES) }),
  }),
  async (req: Request, res: Response) => {
    const b = req.body as { username: string; password: string; displayName?: string; role: "admin" | "operator" };
    const a = await Admin.create({ ...b, displayName: b.displayName ?? b.username, passwordHash: await bcrypt.hash(b.password, 12) });
    await audit(req, "admin.create", a.username, { role: a.role });
    res.status(201).json({ id: String(a._id) });
  },
);

adminsRouter.patch(
  "/:id",
  validate({
    params: idParams,
    body: z.object({
      role: z.enum(ROLES).optional(),
      disabled: z.boolean().optional(),
      displayName: z.string().max(64).optional(),
      password: passwordSchema.optional(),
    }),
  }),
  async (req: Request, res: Response) => {
    const a = await Admin.findById(param(req)).select("+passwordHash");
    if (!a) throw notFound();
    const b = req.body as { role?: "admin" | "operator"; disabled?: boolean; displayName?: string; password?: string };
    if (String(a._id) === req.user!.id && (b.disabled || (b.role && b.role !== "admin"))) {
      throw badRequest("Không thể tự khóa hoặc hạ quyền chính mình");
    }
    if (b.role) a.role = b.role;
    if (b.displayName !== undefined) a.displayName = b.displayName;
    if (b.disabled !== undefined) {
      a.disabled = b.disabled;
      a.tokenVersion += 1;
    }
    if (b.password) {
      a.passwordHash = await bcrypt.hash(b.password, 12);
      a.tokenVersion += 1;
    }
    await a.save();
    await audit(req, "admin.update", a.username, { role: b.role, disabled: b.disabled, passwordChanged: !!b.password });
    res.json({ ok: true });
  },
);

adminsRouter.delete("/:id", validate({ params: idParams }), async (req: Request, res: Response) => {
  if (param(req) === req.user!.id) throw badRequest("Không thể xóa chính mình");
  const a = await Admin.findByIdAndDelete(param(req));
  if (!a) throw notFound();
  await audit(req, "admin.delete", a.username);
  res.json({ ok: true });
});
