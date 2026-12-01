// Supabase Edge Function: provision-captain
// Deploy with: supabase functions deploy provision-captain
//
// This function uses the Supabase Admin API (service role key) to:
// 1. Create an auth user for the new captain
// 2. Create their profile row with role='captain'
// 3. Assign them as the captain of a team
//
// The service role key NEVER leaves this server-side function.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    // 1. Verify the calling user is an admin
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing authorization header' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Create a client with the caller's JWT to verify their role
    const callerClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: authHeader } } }
    );

    const { data: { user: callerUser }, error: callerError } = await callerClient.auth.getUser();
    if (callerError || !callerUser) {
      return new Response(JSON.stringify({ error: 'Invalid authentication token' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Check caller is admin
    const { data: callerProfile, error: profileError } = await callerClient
      .from('profiles')
      .select('role')
      .eq('id', callerUser.id)
      .single();

    if (profileError || !callerProfile || callerProfile.role !== 'admin') {
      return new Response(JSON.stringify({ error: 'Forbidden: Only admins can provision captain accounts' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 2. Parse request body
    const { email, display_name, team_id, temporary_password } = await req.json();

    if (!email || !team_id) {
      return new Response(JSON.stringify({ error: 'email and team_id are required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 3. Use admin client (service role key — stays server-side only)
    const adminClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      { auth: { autoRefreshToken: false, persistSession: false } }
    );

    // 4. Check team exists and is unassigned
    const { data: team, error: teamError } = await adminClient
      .from('teams')
      .select('id, name, captain_user_id')
      .eq('id', team_id)
      .single();

    if (teamError || !team) {
      return new Response(JSON.stringify({ error: 'Team not found' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (team.captain_user_id) {
      return new Response(JSON.stringify({ error: `Team "${team.name}" already has a captain assigned.` }), {
        status: 409,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 5. Create auth user
    const password = temporary_password || crypto.randomUUID().replace(/-/g, '').slice(0, 16) + 'Aa1!';
    const { data: newUser, error: createError } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true, // bypass email confirmation for internal use
      user_metadata: { display_name: display_name || email },
    });

    if (createError || !newUser.user) {
      return new Response(JSON.stringify({ error: `Failed to create auth user: ${createError?.message}` }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const captainUserId = newUser.user.id;

    // 6. Create profile row
    const { error: profileInsertError } = await adminClient.from('profiles').insert({
      id: captainUserId,
      email,
      display_name: display_name || email,
      role: 'captain',
    });

    if (profileInsertError) {
      // Rollback: delete the auth user we just created
      await adminClient.auth.admin.deleteUser(captainUserId);
      return new Response(JSON.stringify({ error: `Failed to create profile: ${profileInsertError.message}` }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 7. Assign captain to team
    const { error: assignError } = await adminClient
      .from('teams')
      .update({ captain_user_id: captainUserId })
      .eq('id', team_id);

    if (assignError) {
      // Rollback: delete user and profile
      await adminClient.auth.admin.deleteUser(captainUserId);
      return new Response(JSON.stringify({ error: `Failed to assign captain to team: ${assignError.message}` }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 8. Return success (include temporary password only in response — admin can share with captain)
    return new Response(
      JSON.stringify({
        success: true,
        captain_user_id: captainUserId,
        email,
        team_name: team.name,
        temporary_password: password,
        message: `Captain account created for ${email} and assigned to ${team.name}. Share the temporary password securely.`,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err?.message ?? 'Internal server error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
