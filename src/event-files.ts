// Public files for the event page only. The service line is supplied by
// sandbox.ts after the same activation, date and E.164 checks as SMS.
export const contactPath = "/Butler.vcf";
export const shortcutPath =
  /^\/Butler-(?:(?:Arrive|Leave)-(?:en|zh|es|ja|ko|ar|fr|de)|(?:Arrival|Notify)-(?:en|zh))\.shortcut$/;

export async function eventFile(
  req: Request,
  line: string | undefined,
  assets: Fetcher,
) {
  const { pathname, origin } = new URL(req.url);
  const headers = new Headers({
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  if (!line || !/^\+[1-9]\d{7,14}$/.test(line)) {
    return new Response(null, { status: 410, headers });
  }
  if (pathname === contactPath) {
    const card = [
      "BEGIN:VCARD",
      "VERSION:3.0",
      "N:;Butler;;;",
      "FN:Butler",
      "TEL;TYPE=CELL:" + line,
      "END:VCARD",
      "",
    ].join("\r\n");
    headers.set("content-type", "text/vcard; charset=utf-8");
    headers.set("content-disposition", 'inline; filename="Butler.vcf"');
    return new Response(req.method === "HEAD" ? null : card, { headers });
  }
  if (!shortcutPath.test(pathname))
    return new Response(null, { status: 404, headers });
  const asset = await assets.fetch(new URL(pathname, origin));
  if (asset.status !== 200) return new Response(null, { status: 404, headers });
  headers.set("content-type", "application/octet-stream");
  headers.set(
    "content-disposition",
    'attachment; filename="' + pathname.slice(1) + '"',
  );
  return new Response(req.method === "HEAD" ? null : asset.body, { headers });
}
