import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { type ZodTypeAny, z } from "zod";
import { badRequest } from "../utils/errors.js";

/** Validate body/query/params bằng Zod, gán lại giá trị đã parse */
export function validate(schemas: { body?: ZodTypeAny; query?: ZodTypeAny; params?: ZodTypeAny }) {
  return (req: Request, _res: Response, next: NextFunction) => {
    try {
      if (schemas.body) req.body = parse(schemas.body, req.body, "body");
      if (schemas.query) Object.defineProperty(req, "query", { value: parse(schemas.query, req.query, "query"), writable: true });
      if (schemas.params) req.params = parse(schemas.params, req.params, "params");
      next();
    } catch (e) {
      next(e);
    }
  };
}

function parse(schema: ZodTypeAny, data: unknown, where: string) {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest(`Dữ liệu không hợp lệ (${where})`, r.error.flatten());
  return r.data;
}

export const objectId = z.string().refine((v) => mongoose.isValidObjectId(v), "ID không hợp lệ");
export const idParams = z.object({ id: objectId });

/** Lấy route param dạng string (Express 5 typing cho phép string[]) */
export const param = (req: { params: Record<string, string | string[] | undefined> }, key = "id"): string => {
  const v = req.params[key];
  return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
};
