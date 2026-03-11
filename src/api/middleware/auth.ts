import type { Context, Next } from "hono";

export async function authMiddleware(c: Context, next: Next) {
  const apiKey = c.req.header("Authorization")?.replace("Bearer ", "");

  if (!apiKey || apiKey !== process.env.API_KEY) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  await next();
}
