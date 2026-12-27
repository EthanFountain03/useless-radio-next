import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { SignJWT, importPKCS8 } from 'https://esm.sh/jose@5'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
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

    // Read all device tokens using service role (bypasses RLS)
    const serviceClient = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    )

    // Users who've turned this category off — their linked devices are skipped.
    // Devices with no user_id (registered before sign-in, or never linked) always get it.
    const { data: optedOut, error: optedOutError } = await serviceClient
      .from('profiles')
      .select('id')
      .eq(prefColumn, false)
    if (optedOutError) throw optedOutError
    const optedOutIds = new Set((optedOut || []).map((p: { id: string }) => p.id))

    const { data: allTokens, error: tokensError } = await serviceClient
      .from('push_tokens')
      .select('device_token, user_id')

    if (tokensError) throw tokensError
    const tokens = (allTokens || []).filter((t: { user_id: string | null }) => !t.user_id || !optedOutIds.has(t.user_id))
    if (!tokens.length) {
      return new Response(JSON.stringify({ sent: 0, message: 'No registered devices' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    // Build APNs JWT (valid 60 minutes; re-created per request for simplicity)
    const teamId    = Deno.env.get('APNS_TEAM_ID')!
    const keyId     = Deno.env.get('APNS_KEY_ID')!
    const authKeyPem = Deno.env.get('APNS_AUTH_KEY')!.replace(/\\n/g, '\n')
    const bundleId  = Deno.env.get('APNS_BUNDLE_ID') || 'com.uselessradio.app'
    const sandbox   = Deno.env.get('APNS_SANDBOX') === 'true'
    const apnsHost  = sandbox
      ? 'https://api.sandbox.push.apple.com'
      : 'https://api.push.apple.com'

    const privateKey = await importPKCS8(authKeyPem, 'ES256')
    const jwt = await new SignJWT({})
      .setProtectedHeader({ alg: 'ES256', kid: keyId })
      .setIssuedAt()
      .setIssuer(teamId)
      .sign(privateKey)

    // Send to every token in parallel
    let sent = 0
    const staleTokens: string[] = []

    await Promise.all(tokens.map(async ({ device_token }) => {
      const res = await fetch(`${apnsHost}/3/device/${device_token}`, {
        method: 'POST',
        headers: {
          'authorization': `bearer ${jwt}`,
          'apns-topic': bundleId,
          'apns-push-type': 'alert',
          'apns-priority': '10',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          aps: {
            alert: { title, body: body || '' },
            sound: 'default',
            badge: 1,
          }
        })
      })

      if (res.ok) {
        sent++
      } else if (res.status === 410 || res.status === 400) {
        // Unregistered or bad device token — clean up
        staleTokens.push(device_token)
      }
    }))

    // Remove stale tokens
    if (staleTokens.length > 0) {
      await serviceClient
        .from('push_tokens')
        .delete()
        .in('device_token', staleTokens)
    }

    return new Response(JSON.stringify({ sent, staleRemoved: staleTokens.length }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    })

  } catch (e) {
    return new Response(JSON.stringify({ error: (e as Error).message }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    })
  }
})
