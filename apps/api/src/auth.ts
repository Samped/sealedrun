import { randomBytes } from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { prisma } from "./db.js";

export async function createSessionForEmail(email: string) {
  const normalized = email.trim().toLowerCase();
  if (!normalized.includes("@")) throw new Error("Invalid email");
  const user = await prisma.user.upsert({
    where: { email: normalized },
    create: { email: normalized },
    update: {},
  });
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60_000);
  await prisma.session.create({ data: { token, userId: user.id, expiresAt } });
  return { token, user };
}

export async function userFromToken(token: string | undefined) {
  if (!token) return null;
  const session = await prisma.session.findUnique({
    where: { token },
    include: { user: true },
  });
  if (!session || session.expiresAt < new Date()) return null;
  return session.user;
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice(7) : req.headers["x-session-token"];
  const value = typeof token === "string" ? token : undefined;
  void userFromToken(value).then((user) => {
    if (!user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    (req as Request & { user: typeof user; sessionToken?: string }).user = user;
    (req as Request & { sessionToken?: string }).sessionToken = value;
    next();
  });
}

export async function revokeSession(token: string | undefined) {
  if (!token) return;
  await prisma.session.deleteMany({ where: { token } });
}
