-- Retour arrière de deferred/20261209000000_restrict_drivers_read.sql
-- Rouvre la lecture de toutes les colonnes de tous les chauffeurs actifs par tout utilisateur connecté.

-- 1. drivers
DROP POLICY IF EXISTS "clients_view_linked_drivers" ON public.drivers;
CREATE POLICY "clients_can_view_active_drivers" ON public.drivers
  FOR SELECT TO authenticated
  USING (status = 'active'::text);

-- 2. vehicles
DROP POLICY IF EXISTS "vehicles_public_read_active" ON public.vehicles;
CREATE POLICY "vehicles_public_read_active" ON public.vehicles
  FOR SELECT TO anon, authenticated
  USING (
    deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM public.drivers d WHERE d.id = vehicles.driver_id AND d.status = 'active'::text)
  );

-- 3. get_available_drivers : version d'origine (SECURITY INVOKER, toutes les colonnes)
CREATE OR REPLACE FUNCTION public.get_available_drivers(p_date date, p_time time without time zone)
RETURNS SETOF drivers
LANGUAGE sql
STABLE
AS $function$
  with eligible as (
    select d.*
    from public.drivers d
    where d.status = 'active'
      and exists (
        select 1
        from public.get_driver_subscription_status(d.id) sub_status
        where sub_status.can_accept_more_bookings = true
      )
      and exists (
        select 1 from public.driver_availability a
        where a.driver_id = d.id
          and a.date::date = p_date
          and a.is_available = true
          and a.start_time::time <= p_time
          and a.end_time::time >= p_time
      )
      and not exists (
        select 1 from public.driver_availability a2
        where a2.driver_id = d.id
          and a2.date::date = p_date
          and a2.is_available = false
          and a2.start_time::time <= p_time
          and a2.end_time::time >= p_time
      )
      and not exists (
        select 1 from public.bookings b
        where b.driver_id = d.id
          and b.status in ('accepted','in_progress')
          and date(b.scheduled_time) = p_date
          and abs(extract(epoch from (b.scheduled_time - (p_date::timestamp + p_time)))/60) <= 120
      )
  )
  select * from eligible;
$function$;

-- 4. get_available_drivers_improved
GRANT EXECUTE ON FUNCTION public.get_available_drivers_improved(date, time without time zone, text)
  TO PUBLIC, anon, authenticated;

-- Les fonctions d'aide private.client_linked_to_driver et private.driver_is_active peuvent rester (inoffensives).
