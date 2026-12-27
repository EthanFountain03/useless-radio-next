import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

async function unsubscribeToken(secret: string, userId: string) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(userId))
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('')
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing authorization' }), {
        status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    // Verify caller is an admin
    const userClient = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } }
    )
    const { data: { user } } = await userClient.auth.getUser()
    if (!user) {
      return new Response(JSON.stringify({ error: 'Invalid session' }), {
        status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }
    // Filter to the caller's own row explicitly — profiles is readable by any
    // authenticated user (for display names), so .single() alone would error
    // whenever more than one row is visible under RLS.
    const { data: profile, error: profileError } = await userClient
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .single()

    if (profileError || profile?.role !== 'admin') {
      return new Response(JSON.stringify({ error: 'Admin access required' }), {
        status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    const { title, body, type } = await req.json()
    if (!title) {
      return new Response(JSON.stringify({ error: 'title is required' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }
    // Keep in sync with NOTIFY_TYPES in lib/uselessRadio.ts
    const TYPE_COLUMN: Record<string, string> = {
      general: 'notify_general', video: 'notify_videos', drop: 'notify_drops',
      ticket: 'notify_tickets', live: 'notify_live',
    }
    const prefColumn = TYPE_COLUMN[type] || 'notify_general'

    // Read all opted-in emails using service role (bypasses RLS)
    const serviceClient = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    )
    const { data: recipients, error: recipientsError } = await serviceClient
      .from('profiles')
      .select('id, email')
      .eq('email_opt_in', true)
      .eq(prefColumn, true)
      .not('email', 'is', null)

    if (recipientsError) throw recipientsError
    if (!recipients?.length) {
      return new Response(JSON.stringify({ sent: 0, message: 'No opted-in emails' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    const resendKey  = Deno.env.get('RESEND_API_KEY')!
    const fromEmail  = Deno.env.get('RESEND_FROM_EMAIL') || 'Useless Radio <updates@uselessradio.com>'
    const unsubSecret = Deno.env.get('UNSUB_SECRET')!
    const siteUrl     = Deno.env.get('SITE_URL') || 'https://uselessradio.com'

    let sent = 0
    const errors: string[] = []
    const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

    // Resend's default rate limit is 2 requests/second — pace sends and retry
    // once on 429 so a list bigger than that doesn't silently lose recipients.
    for (const r of recipients) {
      if (!r.email) continue
      try {
        const token = await unsubscribeToken(unsubSecret, r.id)
        const unsubUrl = `${siteUrl}/api/unsubscribe?id=${r.id}&token=${token}`
        const html = `
          <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto;">
            <h2 style="margin-bottom: 4px;">${title}</h2>
            <p style="color: #333;">${body || ''}</p>
            <p><a href="https://uselessradio.com" style="color:#000080;">Check it out on uselessradio.com</a></p>
            <hr style="border: none; border-top: 1px solid #ddd; margin: 24px 0;">
            <p style="font-size: 11px; color: #999;">
              You're receiving this because you opted in on uselessradio.com.
              <a href="${unsubUrl}" style="color:#999;">Unsubscribe</a>
            </p>
          </div>`

        let res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${resendKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ from: fromEmail, to: r.email, subject: title, html })
        })

        if (res.status === 429) {
          const retryAfter = Number(res.headers.get('Retry-After')) || 1
          await sleep(retryAfter * 1000)
          res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${resendKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ from: fromEmail, to: r.email, subject: title, html })
          })
        }

        if (res.ok) {
          sent++
        } else {
          const errBody = await res.text()
          errors.push(`${r.email}: ${errBody}`)
        }
      } catch (e) {
        errors.push(`${r.email}: ${(e as Error).message}`)
      }

      await sleep(550)
    }

    return new Response(JSON.stringify({ sent, failed: errors.length, errors: errors.slice(0, 5) }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    })

  } catch (e) {
    return new Response(JSON.stringify({ error: (e as Error).message }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    })
  }
})
