import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { getDiagram, readDiagramRecovery } from "@/lib/db";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await authenticateRequest(request);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const diagram = await getDiagram(id);
  if (diagram?.userId !== user.id) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const entry = new URL(request.url).searchParams.get("entry");
  if (entry !== null && !/^[1-9]\d{0,17}$/.test(entry)) {
    return NextResponse.json({ error: "Invalid recovery entry" }, { status: 400 });
  }
  const rows = await readDiagramRecovery(id, user.id, entry);
  if (entry && !rows.length) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(entry ? rows[0] : rows);
}
