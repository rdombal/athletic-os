// Fetches a Google Sheet as CSV for the program importer.
// Only docs.google.com spreadsheet links are fetched. The sheet must be shared as
// "Anyone with the link can view" (or published); otherwise Google answers with a
// sign-in page, which we turn into a clear message.
import { sheetsExportUrl } from '../../../programImport'

export async function GET(req) {
  const link = new URL(req.url).searchParams.get('url') || ''
  const exportUrl = sheetsExportUrl(link)
  if (!exportUrl) return Response.json({ error: "That doesn't look like a Google Sheets link." }, { status: 400 })
  try {
    const res = await fetch(exportUrl, { redirect: 'follow', cache: 'no-store' })
    const type = res.headers.get('content-type') || ''
    // A private sheet redirects to accounts.google.com and returns HTML
    // (a shared sheet redirects to *.googleusercontent.com, which is fine)
    if (!res.ok || /text\/html/.test(type) || new URL(res.url).hostname === 'accounts.google.com') {
      return Response.json({ error: "Couldn't open that sheet. In Google Sheets, tap Share and set General access to \"Anyone with the link\", then try again." }, { status: 403 })
    }
    const text = await res.text()
    if (text.length > 2_000_000) return Response.json({ error: 'That sheet is too large to import.' }, { status: 413 })
    return new Response(text, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store' } })
  } catch (err) {
    return Response.json({ error: "Couldn't reach Google Sheets. Try again, or download the sheet as CSV and upload it." }, { status: 502 })
  }
}
