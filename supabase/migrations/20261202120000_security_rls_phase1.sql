/*
  # Durcissement RLS, phase 1 (audit du 2026-12-02)

  À TESTER SUR UN ENVIRONNEMENT DE TEST AVANT LA PRODUCTION (web, Android, iOS).
  Retour arrière : supabase/rollbacks/20261202120000_security_rls_phase1.down.sql

  CORRIGE
    1. bookings : les politiques « Debug » laissaient tout compte présent dans « drivers » (même « pending »,
       inscription ouverte) lire TOUTES les réservations (adresses, GPS, prix, tracking_token).
    2. Inscription : les politiques d'INSERT de clients / drivers acceptaient n'importe quel id pour anon.
       Elles exigent désormais un id réel : soit l'utilisateur connecté, soit un compte Auth créé il y a
       moins de 2 h (la confirmation d'e-mail est active : le profil est inséré sans session, juste après signUp).
    3. clients.status : un client suspendu pouvait se réactiver lui-même (aucun garde-fou, contrairement à drivers).
    4. get_nearby_drivers (anon) : plus de position exacte ni d'identifiant réel pour les appels anonymes,
       rayon plafonné.

  NE CHANGE PAS (voir le compte rendu)
    - is_email_available / is_phone_number_available : l'inscription anonyme en dépend.
    - drivers lisible en entier par tout utilisateur connecté (H3) : demande une vue / RPC et une adaptation des apps.
*/

-- =============================================================
-- 1. bookings : suppression des politiques « Debug »
--    (« Chauffeurs peuvent voir les réservations qui leur sont assignées » et
--     « Chauffeurs peuvent accepter des réservations » couvrent déjà driver_id = auth.uid())
-- =============================================================
DROP POLICY IF EXISTS "Debug - Chauffeurs peuvent voir toutes leurs réservations" ON public.bookings;
DROP POLICY IF EXISTS "Debug - Chauffeurs peuvent mettre à jour leurs réservations" ON public.bookings;

-- =============================================================
-- 2. Inscription clients / drivers : id obligatoirement réel
-- =============================================================
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO anon, authenticated;

-- Vrai si l'id correspond à un compte Auth créé il y a moins de 2 h.
-- Schéma « private » : non exposé par l'API REST, utilisable par les politiques.
CREATE OR REPLACE FUNCTION private.signup_profile_allowed(p_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.id = p_id
      AND u.created_at > now() - interval '2 hours'
  );
$$;
REVOKE ALL ON FUNCTION private.signup_profile_allowed(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.signup_profile_allowed(uuid) TO anon, authenticated;

DROP POLICY IF EXISTS "drivers_can_signup" ON public.drivers;
CREATE POLICY "drivers_can_signup" ON public.drivers
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    id = (SELECT auth.uid())
    OR private.signup_profile_allowed(id)
  );

DROP POLICY IF EXISTS "clients_signup_policy" ON public.clients;
CREATE POLICY "clients_signup_policy" ON public.clients
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    id = (SELECT auth.uid())
    OR private.signup_profile_allowed(id)
  );

-- =============================================================
-- 3. clients : statut et suppression non modifiables par le client
--    (équivalent de protect_driver_status pour drivers)
--    Autorisé : pending <-> active (flux d'inscription existants).
--    Interdit hors administration : entrer dans / sortir de « suspended », mettre « deleted », toucher deleted_at.
--    service_role, postgres et les fonctions SECURITY DEFINER (admin-moderate-user, delete-account) passent.
-- =============================================================
CREATE OR REPLACE FUNCTION public.protect_client_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  IF EXISTS (SELECT 1 FROM public.admin_users WHERE id = auth.uid()) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS NOT NULL AND NEW.status NOT IN ('pending', 'active') THEN
      NEW.status := 'pending';
    END IF;
    NEW.deleted_at := NULL;
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status
     AND (OLD.status IN ('suspended', 'deleted') OR NEW.status IN ('suspended', 'deleted')) THEN
    RAISE EXCEPTION 'forbidden_status_change: le statut du compte est géré par l''administration.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    RAISE EXCEPTION 'forbidden_client_columns: colonne non modifiable.' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_protect_client_columns ON public.clients;
CREATE TRIGGER trigger_protect_client_columns
  BEFORE INSERT OR UPDATE ON public.clients
  FOR EACH ROW EXECUTE FUNCTION public.protect_client_columns();

-- =============================================================
-- 4. get_nearby_drivers : appels anonymes floutés, rayon plafonné
--    Même signature et mêmes colonnes de retour (les apps ne changent pas).
--    anon        : position arrondie (~110 m), identifiant pseudonyme (change chaque jour), rayon <= 10 km
--    authenticated / service_role / appels internes : identiques à avant, rayon <= 50 km
-- =============================================================
CREATE OR REPLACE FUNCTION public.get_nearby_drivers(
  p_latitude double precision,
  p_longitude double precision,
  p_radius_km double precision DEFAULT 2,
  p_max_age_seconds integer DEFAULT 120
)
RETURNS TABLE(
  driver_id uuid,
  latitude double precision,
  longitude double precision,
  heading double precision,
  vehicle_type text,
  distance_km double precision,
  updated_at timestamp with time zone
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_anon boolean := COALESCE(auth.role(), '') = 'anon';
  v_radius double precision := LEAST(GREATEST(COALESCE(p_radius_km, 2), 0), CASE WHEN COALESCE(auth.role(), '') = 'anon' THEN 10 ELSE 50 END);
BEGIN
  RETURN QUERY
  WITH candidates AS (
    SELECT
      dl.driver_id,
      dl.latitude,
      dl.longitude,
      dl.heading,
      dl.vehicle_type,
      dl.updated_at,
      (
        2 * 6371 * asin(
          sqrt(
            sin(radians((dl.latitude - p_latitude) / 2)) ^ 2
            + cos(radians(p_latitude))
              * cos(radians(dl.latitude))
              * sin(radians((dl.longitude - p_longitude) / 2)) ^ 2
          )
        )
      ) AS distance_km
    FROM public.driver_locations dl
    INNER JOIN public.drivers d ON d.id = dl.driver_id
    WHERE d.status = 'active'
      AND d.is_online = true
      AND COALESCE(d.driver_type, 'vtc') IN ('vtc', 'both')
      AND dl.updated_at >= now() - make_interval(secs => p_max_age_seconds)
      AND NOT public.driver_has_blocking_booking(dl.driver_id)
  )
  SELECT
    CASE WHEN v_anon THEN md5(c.driver_id::text || current_date::text)::uuid ELSE c.driver_id END,
    CASE WHEN v_anon THEN round(c.latitude::numeric, 3)::double precision ELSE c.latitude END,
    CASE WHEN v_anon THEN round(c.longitude::numeric, 3)::double precision ELSE c.longitude END,
    c.heading,
    c.vehicle_type,
    c.distance_km,
    c.updated_at
  FROM candidates c
  WHERE c.distance_km <= v_radius
  ORDER BY c.distance_km ASC
  LIMIT 50;
END;
$function$;
