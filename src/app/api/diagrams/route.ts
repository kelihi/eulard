import { NextResponse } from "next/server";
import { z } from "zod";
import { listDiagrams, createDiagram } from "@/lib/db";
import { authenticateRequest } from "@/lib/auth";
import { generateId } from "@/lib/utils";
import { logger } from "@/lib/logger";

export async function GET(request: Request) {
  const requestId = request.headers.get("x-request-id") ?? undefined;
  const log = logger.apiRequest("GET", "/api/diagrams", { requestId });
  try {
    const user = await authenticateRequest(request);
    if (!user) {
      log.done(401, "unauthorized");
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const params = new URL(request.url).searchParams;
    const paged = ["title", "limit", "offset"].some(key => params.has(key));
    const page = listPageSchema.safeParse(Object.fromEntries(params));
    if (!page.success) {
      return NextResponse.json({ error: "Invalid diagram list parameters" }, { status: 400 });
    }
    const diagrams = await listDiagrams(user.id, user.email, paged ? page.data : undefined);
    log.done(200, `listed ${diagrams.length} diagrams`, { userId: user.id });
    return NextResponse.json(diagrams);
  } catch (err) {
    log.fail(err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}

const listPageSchema = z.object({
  title: z.string().max(200).default(""),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});

const createSchema = z.object({
  title: z.string().min(1).max(200).optional().default("Untitled Diagram"),
  code: z
    .string()
    .max(50000)
    .optional()
    .default("flowchart TB\n    A[Start] --> B[End]"),
  folderId: z.string().optional(),
});

export async function POST(request: Request) {
  const requestId = request.headers.get("x-request-id") ?? undefined;
  const log = logger.apiRequest("POST", "/api/diagrams", { requestId });
  try {
    const user = await authenticateRequest(request);
    if (!user) {
      log.done(401, "unauthorized");
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const parsed = createSchema.safeParse(body);

    if (!parsed.success) {
      log.done(400, "validation error");
      return NextResponse.json({ error: parsed.error.message }, { status: 400 });
    }

    const id = generateId();
    const diagram = await createDiagram(
      id,
      parsed.data.title,
      parsed.data.code,
      user.id,
      parsed.data.folderId
    );
    if (!diagram) return NextResponse.json({ error: "Destination folder unavailable" }, { status: 404 });
    log.done(201, `created diagram ${id}`, { userId: user.id });
    return NextResponse.json(diagram, { status: 201 });
  } catch (err) {
    log.fail(err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
