export function GET() {
  return Response.json({ error: "This workflow editor has been retired." }, { status: 410 });
}

export const PUT = GET;
