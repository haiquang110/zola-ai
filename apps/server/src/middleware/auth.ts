import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import type { Role } from "@qza/shared";
import { env } from "../config/env.js";
import { Admin } from "../database/models.js";
import { forbidden, unauthorized } from "../utils/errors.js";

export const AUTH_COOKIE = "qza_session";

export interface AuthUser {
  id: string;
  username: string;
  role: Role;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

interface TokenPayload {
  sub: string;
  u: string;
  r: Role;
  v: number;
}

export function signToken(user: { id: string; username: string; role: Role; tokenVersion: number }): string {
  const payload: TokenPayload = { sub: user.id, u: user.username, r: user.role, v: user.tokenVersion };
  return jwt.sign(payload, env.JWT_SECRET, { expiresIn: `${env.JWT_EXPIRES_HOURS}h`, algorithm: "HS256" });
}

/** Xác thực token + kiểm tra tài khoản còn hoạt động & tokenVersion (để thu hồi phiên) */
export async function verifyToken(token: string | undefined): Promise<AuthUser | null> {
  if (!token) return null;
  try {
    const p = jwt.verify(token, env.JWT_SECRET, { algorithms: ["HS256"] }) as TokenPayload;
    const admin = await Admin.findById(p.sub).select("username role disabled tokenVersion").lean();
    if (!admin || admin.disabled || admin.tokenVersion !== p.v) return null;
    return { id: String(admin._id), username: admin.username, role: admin.role as Role };
  } catch {
    return null;
  }
}

export function tokenFromRequest(req: Request): string | undefined {
  const c = (req.cookies as Record<string, string> | undefined)?.[AUTH_COOKIE];
  if (c) return c;
  const h = req.headers.authorization;
  if (h?.startsWith("Bearer ")) return h.slice(7);
  return undefined;
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const user = await verifyToken(tokenFromRequest(req));
  if (!user) return next(unauthorized());
  req.user = user;
  next();
}

export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(unauthorized());
    if (!roles.includes(req.user.role)) return next(forbidden("Chức năng này chỉ dành cho quản trị viên"));
    next();
  };
}

export const adminOnly = requireRole("admin");
