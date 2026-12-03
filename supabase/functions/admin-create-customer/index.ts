import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-application-name, x-supabase-api-version',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse({ error: 'Missing Supabase server configuration' }, 500)
    }

    const authHeader = req.headers.get('Authorization')
    if (!authHeader?.startsWith('Bearer ')) {
      return jsonResponse({ error: 'Unauthorized' }, 401)
    }

    const token = authHeader.replace('Bearer ', '').trim()
    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })

    // Verify caller is an authenticated admin
    const {
      data: { user: caller },
      error: authError,
    } = await supabaseAdmin.auth.getUser(token)

    if (authError || !caller) {
      return jsonResponse({ error: 'Unauthorized' }, 401)
    }

    const { data: callerProfile, error: callerProfileError } = await supabaseAdmin
      .from('profiles')
      .select('role')
      .eq('id', caller.id)
      .single()

    if (callerProfileError || callerProfile?.role !== 'admin') {
      return jsonResponse({ error: 'Forbidden: admin access required' }, 403)
    }

    const { full_name, phone, email } = await req.json()
    const cleanName = typeof full_name === 'string' ? full_name.trim() : ''
    const cleanPhone = typeof phone === 'string' ? phone.trim() : ''
    const cleanEmail = typeof email === 'string' ? email.trim() : ''

    if (!cleanName || !cleanPhone) {
      return jsonResponse({ error: 'Customer name and phone number are required' }, 400)
    }

    // Check for existing profile with same phone
    const { data: existingByPhone } = await supabaseAdmin
      .from('profiles')
      .select('id, full_name')
      .eq('phone', cleanPhone)
      .maybeSingle()

    if (existingByPhone) {
      return jsonResponse(
        { error: `A customer with phone ${cleanPhone} already exists (${existingByPhone.full_name || 'Existing user'}).` },
        409,
      )
    }

    // Create auth.users record first so profiles_id_fkey is satisfied.
    // Use a synthetic email fallback when no email is provided so it works even if phone auth is disabled.
    const digitsOnly = cleanPhone.replace(/\D/g, '') || crypto.randomUUID().slice(0, 8)
    const authEmail = cleanEmail || `pos.${digitsOnly}.${Date.now()}@noemail.foodiq.local`

    const { data: createdAuth, error: createUserError } = await supabaseAdmin.auth.admin.createUser({
      email: authEmail,
      email_confirm: true,
      user_metadata: {
        full_name: cleanName,
        phone: cleanPhone,
        role: 'customer',
      },
    })

    if (createUserError || !createdAuth.user) {
      return jsonResponse(
        { error: createUserError?.message || 'Failed to create auth user' },
        400,
      )
    }

    // Upsert profile (safe whether or not an auth trigger already created a skeleton row)
    const { data: profile, error: profileError } = await supabaseAdmin
      .from('profiles')
      .upsert(
        {
          id: createdAuth.user.id,
          full_name: cleanName,
          phone: cleanPhone,
          email: cleanEmail || null,
          role: 'customer',
          is_active: true,
          is_subscription_eligible: true,
          total_orders: 0,
          total_spent: 0,
          marketing_opt_in: true,
        },
        { onConflict: 'id' },
      )
      .select()
      .single()

    if (profileError) {
      // Clean up orphaned auth user if profile upsert fails
      await supabaseAdmin.auth.admin.deleteUser(createdAuth.user.id)
      return jsonResponse({ error: profileError.message }, 400)
    }

    return jsonResponse({ customer: profile }, 200)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error'
    return jsonResponse({ error: message }, 500)
  }
})

