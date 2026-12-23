import { authorize } from "@/lib/auth/guard";
import { cardCode, findByCard } from "@/lib/keda/parent";

export async function POST(request: Request) {
  const auth = await authorize("push.send");
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  const code = cardCode(body && typeof body === "object" && "code" in body ? body.code : null);
  if (!code) return Response.json({ error: "Scan the QR code on a KEDA student card." }, { status: 400 });
  const student = await findByCard(code);
  if (!student) return Response.json({ error: "This card does not match an active student." }, { status: 404 });
  return Response.json({ id: student.id });
}
