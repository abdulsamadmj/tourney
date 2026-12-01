-- ============================================================================
-- REAL TOURNAMENT IMPORT SCRIPT
-- Imports:
--   - 9 Captain Auth accounts + profiles (email: <firstname>@gmail.com, pass: <firstname>@123)
--   - 9 Teams (<Firstname> Team) + 9 Wallets (1000 tokens each)
--   - 36 Pre-registered Team Players (9 captains + 27 members)
--   - 31 Auction Pool Players
-- ============================================================================

DO $$
DECLARE
  v_tourn_id UUID;
  v_cap_id   UUID;
  v_team_id  UUID;
  v_pl_id    UUID;

  -- Helper variables for loop
  v_teams_json JSONB := '[
    {
      "team_name": "AlRayyan Team",
      "slug": "alrayyan-team",
      "color": "#10b981",
      "email": "alrayyan@gmail.com",
      "pass": "alrayyan@123",
      "captain": {"name": "AlRayyan Arshad", "org": "Model Engineering College", "phone": "8289975897", "pos": "ALL_ROUNDER", "raw_pos": "Forward, Defence"},
      "members": [
        {"name": "Varun", "org": "Model Engineering College", "phone": "9746696256", "pos": "ALL_ROUNDER", "raw_pos": "Forward, Defence"},
        {"name": "Vyshnav", "org": "Model Engineering College", "phone": "9846272166", "pos": "MID", "raw_pos": "Midfield"},
        {"name": "Sivaprasad", "org": "Model Engineering College", "phone": "9778590566", "pos": "ALL_ROUNDER", "raw_pos": "Forward, Defence"}
      ]
    },
    {
      "team_name": "Aiwin Team",
      "slug": "aiwin-team",
      "color": "#3b82f6",
      "email": "aiwin@gmail.com",
      "pass": "aiwin@123",
      "captain": {"name": "Aiwin Manuel Benny", "org": "Mar Athanasius College of Engineering", "phone": "8848632101", "pos": "GK", "raw_pos": "GoalKeeper"},
      "members": [
        {"name": "Shaman nv", "org": "Mar Athanasius College of Engineering", "phone": "9947125854", "pos": "MID", "raw_pos": "Midfield"},
        {"name": "Adhish", "org": "Mar Athanasius College of Engineering", "phone": "9656891605", "pos": "DEF", "raw_pos": "Defence"},
        {"name": "Amal Narayan", "org": "Mar Athanasius College of Engineering", "phone": "9048372356", "pos": "FWD", "raw_pos": "Forward"}
      ]
    },
    {
      "team_name": "Rahul Team",
      "slug": "rahul-team",
      "color": "#ef4444",
      "email": "rahul@gmail.com",
      "pass": "rahul@123",
      "captain": {"name": "RAHUL RAJ K", "org": "TinkerSpace Calicut", "phone": "7902384521", "pos": "DEF", "raw_pos": "Defence"},
      "members": [
        {"name": "Vyshnav", "org": "TinkerSpace Calicut", "phone": "8590891505", "pos": "MID", "raw_pos": "Midfield"},
        {"name": "Anshid", "org": "TinkerSpace Calicut", "phone": "7012438227", "pos": "FWD", "raw_pos": "Forward"},
        {"name": "Jasim cm", "org": "TinkerSpace Calicut", "phone": "7034191969", "pos": "MID", "raw_pos": "Midfield"}
      ]
    },
    {
      "team_name": "Aibel Team",
      "slug": "aibel-team",
      "color": "#f59e0b",
      "email": "aibel@gmail.com",
      "pass": "aibel@123",
      "captain": {"name": "Aibel Abraham", "org": "BCabs", "phone": "9447890290", "pos": "MID", "raw_pos": "Midfield"},
      "members": [
        {"name": "Adbul Khadar", "org": "TinkerSpace", "phone": "9895768719", "pos": "DEF", "raw_pos": "Defence"},
        {"name": "Shane", "org": "Film Maker", "phone": "7994769496", "pos": "FWD", "raw_pos": "Forward"},
        {"name": "Aswin", "org": "TinkerSpace", "phone": "9544062969", "pos": "MID", "raw_pos": "Midfield"}
      ]
    },
    {
      "team_name": "Ryyan Team",
      "slug": "ryyan-team",
      "color": "#8b5cf6",
      "email": "ryyan@gmail.com",
      "pass": "ryyan@123",
      "captain": {"name": "Ryyan Safar", "org": "Lascade", "phone": "9446709197", "pos": "FWD", "raw_pos": "Forward"},
      "members": [
        {"name": "Fuad Sanin", "org": "Hoomans", "phone": "9746620565", "pos": "DEF", "raw_pos": "Defence"},
        {"name": "Suraj Ottathund", "org": "Kyne", "phone": "9947311369", "pos": "MID", "raw_pos": "Midfield"},
        {"name": "Adithyan SV", "org": "IBM", "phone": "8547869926", "pos": "GK", "raw_pos": "GoalKeeper"}
      ]
    },
    {
      "team_name": "Mohammed Team",
      "slug": "mohammed-team",
      "color": "#06b6d4",
      "email": "mohammed@gmail.com",
      "pass": "mohammed@123",
      "captain": {"name": "Mohammed Shan", "org": "Tinkerhub", "phone": "7736273307", "pos": "FWD", "raw_pos": "Forward"},
      "members": [
        {"name": "Salman faris", "org": "Makergram", "phone": "+917736626642", "pos": "DEF", "raw_pos": "Defence"},
        {"name": "Shaiz", "org": "Tinkerhub", "phone": "+917907851314", "pos": "FWD", "raw_pos": "Forward"},
        {"name": "Midlaj C", "org": "Clusterdev", "phone": "+918075608446", "pos": "MID", "raw_pos": "Midfield"}
      ]
    },
    {
      "team_name": "Achuth Team",
      "slug": "achuth-team",
      "color": "#ec4899",
      "email": "achuth@gmail.com",
      "pass": "achuth@123",
      "captain": {"name": "Achuth S Pai", "org": "Switch", "phone": "8921307519", "pos": "ALL_ROUNDER", "raw_pos": "Midfield, GoalKeeper"},
      "members": [
        {"name": "Habeeb", "org": "TinkerHub foundation", "phone": "9744116364", "pos": "MID", "raw_pos": "Midfield"},
        {"name": "Akhil Sam", "org": "TinkerHub foundation", "phone": "6282351729", "pos": "ALL_ROUNDER", "raw_pos": "Forward, Defence"},
        {"name": "Johan", "org": "Hoomans", "phone": "8075843767", "pos": "MID", "raw_pos": "Midfield"}
      ]
    },
    {
      "team_name": "Kiran Team",
      "slug": "kiran-team",
      "color": "#f97316",
      "email": "kiran@gmail.com",
      "pass": "kiran@123",
      "captain": {"name": "Kiran", "org": "Cusat", "phone": "9497474176", "pos": "ALL_ROUNDER", "raw_pos": "Forward, GoalKeeper"},
      "members": [
        {"name": "Adithyan", "org": "Cusat", "phone": "8921081719", "pos": "ALL_ROUNDER", "raw_pos": "Midfield, Defence"},
        {"name": "Suryajith", "org": "Cusat", "phone": "9995108936", "pos": "ALL_ROUNDER", "raw_pos": "Defence, GoalKeeper"},
        {"name": "Devadath", "org": "Cusat", "phone": "8943393831", "pos": "ALL_ROUNDER", "raw_pos": "Midfield, Defence"}
      ]
    },
    {
      "team_name": "Arun Team",
      "slug": "arun-team",
      "color": "#14b8a6",
      "email": "arun@gmail.com",
      "pass": "arun@123",
      "captain": {"name": "Arun baby", "org": "Tinkerspace", "phone": "8590260356", "pos": "DEF", "raw_pos": "Defence"},
      "members": [
        {"name": "Irfan", "org": "Crozaint", "phone": "7025021695", "pos": "MID", "raw_pos": "Midfield"},
        {"name": "Aslam K A", "org": "VVDN", "phone": "+918590911495", "pos": "DEF", "raw_pos": "Defence"},
        {"name": "Melvin", "org": "Waynet", "phone": "8590695905", "pos": "GK", "raw_pos": "GoalKeeper"}
      ]
    }
  ]'::jsonb;

  v_auction_json JSONB := '[
    {"ord": 1,  "name": "Manikandan Karthik S",     "org": "CUSAT",                                     "phone": "8086429926", "pos": "MID",         "raw_pos": "Midfield"},
    {"ord": 2,  "name": "Lestin Martin",            "org": "Model engineering clg",                     "phone": "8547510596", "pos": "DEF",         "raw_pos": "Defence"},
    {"ord": 3,  "name": "Mohammed Nawf Abdul Karim","org": "Kmct institute of technology and management","phone": "8086199978", "pos": "ALL_ROUNDER", "raw_pos": "Forward, Midfield"},
    {"ord": 4,  "name": "Hashim Mohamed T A",       "org": "Model Engineering College",                 "phone": "7012068896", "pos": "ALL_ROUNDER", "raw_pos": "Midfield, Defence"},
    {"ord": 5,  "name": "Fuad",                     "org": "tinkerspace",                               "phone": "9746620565", "pos": "DEF",         "raw_pos": "Defence"},
    {"ord": 6,  "name": "Shamil muneer",            "org": "Ies college of engineering thrissur",       "phone": "7356568966", "pos": "MID",         "raw_pos": "Midfield"},
    {"ord": 7,  "name": "Albert Reji",              "org": "GEC Idukki",                                "phone": "8590261713", "pos": "ALL_ROUNDER", "raw_pos": "Forward, Midfield"},
    {"ord": 8,  "name": "Arshad T P",               "org": "software developer",                        "phone": "7909102569", "pos": "GK",          "raw_pos": "GoalKeeper"},
    {"ord": 9,  "name": "MUHAMMED HISHAM NK",       "org": "TECHOLAS TECHNOLOGIES",                     "phone": "9633612783", "pos": "FWD",         "raw_pos": "Forward"},
    {"ord": 10, "name": "Javad",                    "org": "Bytsolv",                                   "phone": "7902937442", "pos": "ALL_ROUNDER", "raw_pos": "Forward, Midfield"},
    {"ord": 11, "name": "Ishal Ahammed",            "org": "",                                          "phone": "9496658520", "pos": "MID",         "raw_pos": "Midfield"},
    {"ord": 12, "name": "Ashique",                  "org": "Tridz",                                     "phone": "7994957669", "pos": "MID",         "raw_pos": "Midfield"},
    {"ord": 13, "name": "rizwan",                   "org": "none.",                                     "phone": "8714944461", "pos": "DEF",         "raw_pos": "Defence"},
    {"ord": 14, "name": "Abhijith M R",             "org": "Saasyway",                                  "phone": "8075904194", "pos": "ALL_ROUNDER", "raw_pos": "Midfield, Defence"},
    {"ord": 15, "name": "Ayush k satheesh",         "org": "Gec Palakkad",                              "phone": "8089730997", "pos": "DEF",         "raw_pos": "Defence"},
    {"ord": 16, "name": "Kevin Aloysius",           "org": "THM",                                       "phone": "6238783473", "pos": "ALL_ROUNDER", "raw_pos": "Forward, Midfield"},
    {"ord": 17, "name": "Ruebin Vargheese Joseph",  "org": "School of Engineering, CUSAT",              "phone": "7356896320", "pos": "ALL_ROUNDER", "raw_pos": "Midfield, Defence"},
    {"ord": 18, "name": "ABHIRAM T P",              "org": "Cochin University of Science and Technology","phone": "9746461375", "pos": "MID",         "raw_pos": "Midfield"},
    {"ord": 19, "name": "Abdul Samad M J",          "org": "Bytsolv",                                   "phone": "8921236124", "pos": "FWD",         "raw_pos": "Forward"},
    {"ord": 20, "name": "Arun",                     "org": "Tinker",                                    "phone": "8590963002", "pos": "MID",         "raw_pos": "Midfield"},
    {"ord": 21, "name": "Clinton Baby Thomas",      "org": "Entri App",                                 "phone": "8547705982", "pos": "FWD",         "raw_pos": "Forward"},
    {"ord": 22, "name": "Amal George Sebastian",    "org": "Individual",                                "phone": "7306629033", "pos": "MID",         "raw_pos": "Midfield"},
    {"ord": 23, "name": "Aswanth Madhav",           "org": "Model engineering College",                 "phone": "9037435770", "pos": "DEF",         "raw_pos": "Defence"},
    {"ord": 24, "name": "Desil jose",               "org": "Fisat",                                     "phone": "8848880654", "pos": "MID",         "raw_pos": "Midfield"},
    {"ord": 25, "name": "Alan Roy",                 "org": "Model Engineering College",                 "phone": "9446809388", "pos": "ALL_ROUNDER", "raw_pos": "Forward, GoalKeeper"},
    {"ord": 26, "name": "Neshath",                  "org": "GDCA",                                      "phone": "8590105465", "pos": "DEF",         "raw_pos": "Defence"},
    {"ord": 27, "name": "Aiden",                    "org": "WAYNET Solution",                           "phone": "8891471531", "pos": "ALL_ROUNDER", "raw_pos": "Forward, Midfield"},
    {"ord": 28, "name": "AMAN PETER",               "org": "WayNet Solutions",                          "phone": "9895958453", "pos": "ALL_ROUNDER", "raw_pos": "Forward, Midfield"},
    {"ord": 29, "name": "Ranjith",                  "org": "Waynet",                                    "phone": "9744952216", "pos": "ALL_ROUNDER", "raw_pos": "Defence, GoalKeeper"},
    {"ord": 30, "name": "Adriel Bobby",             "org": "Rajagiri School of Engineering Technology", "phone": "8593940006", "pos": "DEF",         "raw_pos": "Defence"},
    {"ord": 31, "name": "Francis Jyothis T T",      "org": "Model Engineering College",                 "phone": "6282364731", "pos": "FWD",         "raw_pos": "Forward"}
  ]'::jsonb;

  v_t JSONB;
  v_m JSONB;
  v_p JSONB;
  v_notes TEXT;
BEGIN
  -- 1. Get the existing tournament
  SELECT id INTO v_tourn_id FROM public.tournaments LIMIT 1;
  IF v_tourn_id IS NULL THEN
    RAISE EXCEPTION 'No tournament found. Create a tournament row first.';
  END IF;

  -- Update max_teams to 9
  UPDATE public.tournament_settings
  SET max_teams = 9, updated_at = now()
  WHERE tournament_id = v_tourn_id;

  -- 2. Loop through all 9 teams
  FOR v_t IN SELECT * FROM jsonb_array_elements(v_teams_json)
  LOOP
    -- 2a. Find or create Captain Auth User
    SELECT id INTO v_cap_id FROM auth.users WHERE email = v_t->>'email';
    IF v_cap_id IS NULL THEN
      v_cap_id := gen_random_uuid();
      INSERT INTO auth.users (
        instance_id, id, aud, role, email, encrypted_password,
        email_confirmed_at, confirmation_token, recovery_token,
        email_change_token_new, email_change,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at
      ) VALUES (
        '00000000-0000-0000-0000-000000000000',
        v_cap_id,
        'authenticated',
        'authenticated',
        v_t->>'email',
        extensions.crypt(v_t->>'pass', extensions.gen_salt('bf')),
        now(), '', '', '', '',
        '{"provider":"email","providers":["email"]}'::jsonb,
        jsonb_build_object('display_name', v_t->'captain'->>'name'),
        now(), now()
      );

      INSERT INTO auth.identities (
        id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at
      ) VALUES (
        gen_random_uuid(),
        v_cap_id,
        jsonb_build_object('sub', v_cap_id::text, 'email', v_t->>'email'),
        'email',
        v_cap_id::text,
        now(), now(), now()
      );
    END IF;

    -- 2b. Upsert Captain Profile
    INSERT INTO public.profiles (id, email, display_name, role, phone)
    VALUES (
      v_cap_id,
      v_t->>'email',
      v_t->'captain'->>'name',
      'captain',
      v_t->'captain'->>'phone'
    )
    ON CONFLICT (id) DO UPDATE
      SET display_name = EXCLUDED.display_name,
          role = 'captain',
          phone = EXCLUDED.phone;

    -- 2c. Create Team (if not already present)
    SELECT id INTO v_team_id FROM public.teams
    WHERE tournament_id = v_tourn_id AND slug = v_t->>'slug';

    IF v_team_id IS NULL THEN
      INSERT INTO public.teams (
        tournament_id, name, slug, primary_color, secondary_color, captain_user_id, status
      ) VALUES (
        v_tourn_id,
        v_t->>'team_name',
        v_t->>'slug',
        v_t->>'color',
        '#0f172a',
        v_cap_id,
        'active'
      ) RETURNING id INTO v_team_id;

      INSERT INTO public.team_wallets (tournament_id, team_id, allocated_tokens, spent_tokens)
      VALUES (v_tourn_id, v_team_id, 1000, 0)
      ON CONFLICT (team_id) DO NOTHING;
    END IF;

    -- 2d. Insert Captain as Pre-Registered Player + Team Member
    v_notes := COALESCE(NULLIF(v_t->'captain'->>'org', ''), 'Independent')
               || ' • Positions: ' || (v_t->'captain'->>'raw_pos')
               || ' • Ph: ' || (v_t->'captain'->>'phone');

    INSERT INTO public.players (
      tournament_id, full_name, nickname, position, rating, stats, notes, registration_status
    ) VALUES (
      v_tourn_id,
      v_t->'captain'->>'name',
      v_t->'captain'->>'org',
      v_t->'captain'->>'pos',
      80,
      '{}'::jsonb,
      v_notes,
      'pre_registered'
    ) RETURNING id INTO v_pl_id;

    INSERT INTO public.team_members (
      tournament_id, team_id, player_id, assignment_type, acquisition_price
    ) VALUES (
      v_tourn_id, v_team_id, v_pl_id, 'captain', 0
    ) ON CONFLICT (tournament_id, player_id) DO NOTHING;

    -- 2e. Insert 3 Registered Members for this Team
    FOR v_m IN SELECT * FROM jsonb_array_elements(v_t->'members')
    LOOP
      v_notes := COALESCE(NULLIF(v_m->>'org', ''), 'Independent')
                 || ' • Positions: ' || (v_m->>'raw_pos')
                 || ' • Ph: ' || (v_m->>'phone');

      INSERT INTO public.players (
        tournament_id, full_name, nickname, position, rating, stats, notes, registration_status
      ) VALUES (
        v_tourn_id,
        v_m->>'name',
        v_m->>'org',
        v_m->>'pos',
        78,
        '{}'::jsonb,
        v_notes,
        'pre_registered'
      ) RETURNING id INTO v_pl_id;

      INSERT INTO public.team_members (
        tournament_id, team_id, player_id, assignment_type, acquisition_price
      ) VALUES (
        v_tourn_id, v_team_id, v_pl_id, 'pre_registered', 0
      ) ON CONFLICT (tournament_id, player_id) DO NOTHING;
    END LOOP;
  END LOOP;

  -- 3. Insert 31 Auction Pool Players
  FOR v_p IN SELECT * FROM jsonb_array_elements(v_auction_json)
  LOOP
    v_notes := COALESCE(NULLIF(v_p->>'org', ''), 'Independent')
               || ' • Positions: ' || (v_p->>'raw_pos')
               || ' • Ph: ' || (v_p->>'phone');

    INSERT INTO public.players (
      tournament_id, full_name, nickname, position, rating, stats, notes, registration_status
    ) VALUES (
      v_tourn_id,
      v_p->>'name',
      NULLIF(v_p->>'org', ''),
      v_p->>'pos',
      75,
      '{}'::jsonb,
      v_notes,
      'auction_pool'
    ) RETURNING id INTO v_pl_id;

    INSERT INTO public.auction_players (
      tournament_id, player_id, order_index, status, starting_bid
    ) VALUES (
      v_tourn_id,
      v_pl_id,
      (v_p->>'ord')::integer,
      'upcoming',
      50
    ) ON CONFLICT (tournament_id, player_id) DO NOTHING;
  END LOOP;

END $$;
