-- Retour arrière de 20261202120000_security_rls_phase1.sql
-- Rouvre les risques corrigés : lecture de toutes les réservations par tout chauffeur (même « pending »),
-- inscription anonyme avec n'importe quel id, client pouvant lever sa suspension, positions exactes en anon.

-- 1. bookings : politiques « Debug »
CREATE POLICY "Debug - Chauffeurs peuvent voir toutes leurs réservations" ON public.bookings
  FOR SELECT TO authenticated
  USING (
    driver_id = (SELECT auth.uid())
    OR EXISTS (SELECT 1 FROM public.drivers WHERE drivers.id = (SELECT auth.uid()))
  );
CREATE POLICY "Debug - Chauffeurs peuvent mettre à jour leurs réservations" ON public.bookings
  FOR UPDATE TO authenticated
  USING (driver_id = (SELECT auth.uid()))
  WITH CHECK (driver_id = (SELECT auth.uid()));

-- 2. Inscription
DROP POLICY IF EXISTS "drivers_can_signup" ON public.drivers;
CREATE POLICY "drivers_can_signup" ON public.drivers
  FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "clients_signup_policy" ON public.clients;
CREATE POLICY "clients_signup_policy" ON public.clients
  FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP FUNCTION IF EXISTS private.signup_profile_allowed(uuid);

-- 3. clients
DROP TRIGGER IF EXISTS trigger_protect_client_columns ON public.clients;
DROP FUNCTION IF EXISTS public.protect_client_columns();

-- 4. get_nearby_drivers : version d'origine
CREATE OR REPLACE FUNCTION public.get_nearby_drivers(
  p_latitude double precision,
  p_longitude double precision,
  p_radius_km double precision DEFAULT 2,
  p_max_age_seconds integer DEFAULT 120
)
RETURNS TABLE(
  driver_id uuid, latitude double precision, longitude double precision, heading double precision,
  vehicle_type text, distance_km double precision, updated_at timestamp with time zone
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  RETURN QUERY
  WITH candidates AS (
    SELECT
      dl.driver_id, dl.latitude, dl.longitude, dl.heading, dl.vehicle_type, dl.updated_at,
      (
        2 * 6371 * asin(
          sqrt(
            sin(radians((dl.latitude - p_latitude) / 2)) ^ 2
            + cos(radians(p_latitude)) * cos(radians(dl.latitude))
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
  SELECT c.driver_id, c.latitude, c.longitude, c.heading, c.vehicle_type, c.distance_km, c.updated_at
  FROM candidates c
  WHERE c.distance_km <= p_radius_km
  ORDER BY c.distance_km ASC
  LIMIT 50;
END;
$function$;
