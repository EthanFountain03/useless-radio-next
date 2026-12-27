// Public unsubscribe link sent in drop/video/ticket emails. UNSUB_SECRET and
// SUPABASE_SERVICE_ROLE_KEY are set in Vercel env vars — never committed.

function htmlPage(message: string) {
  return `<!DOCTYPE html><html><body style="font-family: sans-serif; text-align: center; padding: 60px 20px;">
    <p>${message}</p>
    <a href="https://uselessradio.com" style="color:#000080;">Back to Useless Radio</a>
  </body></html>`;
}

async function expectedToken(secret: string, userId: string) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(userId));
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  const token = searchParams.get('token');
  const secret = process.env.UNSUB_SECRET;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!id || !token || !secret || !supabaseUrl || !serviceKey) {
    return new Response(htmlPage('This unsubscribe link is invalid.'), { status: 400, headers: { 'Content-Type': 'text/html' } });
  }

  const expected = await expectedToken(secret, id);
  if (token !== expected) {
    return new Response(htmlPage('This unsubscribe link is invalid.'), { status: 400, headers: { 'Content-Type': 'text/html' } });
  }

  const resp = await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${id}`, {
    method: 'PATCH',
    headers: {
      'apikey': serviceKey,
      'Authorization': `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email_opt_in: false }),
  });

  if (!resp.ok) {
    return new Response(htmlPage('Something went wrong — please try again later.'), { status: 500, headers: { 'Content-Type': 'text/html' } });
  }

  return new Response(htmlPage("You're unsubscribed from Useless Radio emails."), { headers: { 'Content-Type': 'text/html' } });
}
