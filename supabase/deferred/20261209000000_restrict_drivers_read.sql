/*
  # Resserrer la lecture de « drivers » (phase B du point H3 de l'audit du 2026-12-02)

  /!\ CASSE LES ANCIENNES VERSIONS DES APPS. NE PAS ACTIVER AVANT LES PRÉREQUIS CI-DESSOUS.
  Retour arrière : supabase/rollbacks/20261209000000_restrict_drivers_read.down.sql

  PRÉREQUIS (tous)
    1. La phase A (20261202130000_driver_public_cards.sql) est appliquée.
    2. Le web ET les apps Android / iOS lisent les fiches de la recherche avec get_driver_public_cards
       (et non plus drivers.select(...) ni les colonnes de get_available_drivers).
    3. app_version_config.min_required_version (et min_required_build) est relevée à la première version qui
       contient ce changement, puis on attend que les anciennes versions soient forcées à la mise à jour.
       Une ancienne version verrait une liste de chauffeurs VIDE dans le formulaire de réservation.
    4. Test sur le projet de test avec les trois apps (voir la liste des scénarios dans le compte rendu).

  CE QUE FAIT LA PHASE B
    - drivers : un client ne lit plus que les chauffeurs LIÉS à lui (course ou proposition colis), au lieu de tous
      les chauffeurs actifs. Les jointures existantes depuis bookings / parcel_quote_proposals continuent de marcher.
    - vehicles : la politique de lecture s'appuie sur une fonction (SECURITY DEFINER) au lieu d'un sous-SELECT sur
      drivers, qui serait filtré par la nouvelle politique et masquerait tous les véhicules.
    - get_available_drivers : devient SECURITY DEFINER et ne renvoie plus que des colonnes d'affichage
      (e-mail, téléphone, permis, jeton push… à NULL). Même signature, même type de retour.
    - get_available_drivers_improved : fermée (aucun appel dans le web ni le mobile ; renvoyait e-mail et téléphone).

  /!\ CHANGEMENT DE COMPORTEMENT À VALIDER : get_available_drivers
    Aujourd'hui elle est SECURITY INVOKER : pour un client, le RLS masque les créneaux « indisponibles »
    (driver_availability.is_available = false) et les courses des autres clients. Ses filtres « pas de blocage » et
    « pas de course acceptée dans les 120 min » ne s'appliquent donc probablement PAS en pratique.
    En SECURITY DEFINER (nécessaire ici), ils deviendraient effectifs : des chauffeurs aujourd'hui proposés alors
    qu'ils sont bloqués ou déjà engagés disparaîtraient de la liste. C'est le comportement voulu par le code,
    mais la liste de résultats changera. À vérifier sur le projet de test avant l'activation.

  RESTE OUVERT APRÈS LA PHASE B (à traiter plus tard)
    - Un client lit encore l'e-mail, le téléphone et le jeton push des chauffeurs avec qui il a une course ou une
      proposition. Les isoler demanderait une table séparée pour les jetons push.
*/

-- =============================================================
-- 1. Fonctions d'aide (schéma « private », non exposé par l'API REST)
-- =============================================================
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO anon, authenticated;

-- Le client connecté a une course ou une proposition colis avec ce chauffeur
CREATE OR REPLACE FUNCTION private.client_linked_to_driver(p_driver uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
           SELECT 1 FROM public.bookings b
           WHERE b.driver_id = p_driver AND b.client_id = (SELECT auth.uid())
         )
      OR EXISTS (
           SELECT 1
           FROM public.parcel_quote_proposals p
           JOIN public.parcel_quote_requests r ON r.id = p.request_id
           WHERE p.driver_id = p_driver AND r.client_id = (SELECT auth.uid())
         );
$$;

CREATE OR REPLACE FUNCTION private.driver_is_active(p_driver uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.drivers d WHERE d.id = p_driver AND d.status = 'active');
$$;

REVOKE ALL ON FUNCTION private.client_linked_to_driver(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.driver_is_active(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.client_linked_to_driver(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.driver_is_active(uuid) TO anon, authenticated;

-- =============================================================
-- 2. Politiques
-- =============================================================
-- 2a. vehicles : ne plus dépendre d'un sous-SELECT filtré par la politique de drivers
DROP POLICY IF EXISTS "vehicles_public_read_active" ON public.vehicles;
CREATE POLICY "vehicles_public_read_active" ON public.vehicles
  FOR SELECT TO anon, authenticated
  USING (deleted_at IS NULL AND private.driver_is_active(driver_id));

-- 2b. drivers : plus de lecture de tous les chauffeurs actifs par tout utilisateur connecté
DROP POLICY IF EXISTS "clients_can_view_active_drivers" ON public.drivers;
CREATE POLICY "clients_view_linked_drivers" ON public.drivers
  FOR SELECT TO authenticated
  USING (private.client_linked_to_driver(id));

-- =============================================================
-- 3. Fonctions de recherche : plus de données de contact
-- =============================================================
-- Même signature et même type de retour (SETOF drivers) : seules les colonnes d'affichage sont renseignées.
CREATE OR REPLACE FUNCTION public.get_available_drivers(p_date date, p_time time without time zone)
RETURNS SETOF drivers
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  WITH eligible AS (
    SELECT d.*
    FROM public.drivers d
    WHERE auth.uid() IS NOT NULL
      AND d.status = 'active'
      AND EXISTS (
        SELECT 1
        FROM public.get_driver_subscription_status(d.id) sub_status
        WHERE sub_status.can_accept_more_bookings = true
      )
      AND EXISTS (
        SELECT 1 FROM public.driver_availability a
        WHERE a.driver_id = d.id
          AND a.date::date = p_date
          AND a.is_available = true
          AND a.start_time::time <= p_time
          AND a.end_time::time >= p_time
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.driver_availability a2
        WHERE a2.driver_id = d.id
          AND a2.date::date = p_date
          AND a2.is_available = false
          AND a2.start_time::time <= p_time
          AND a2.end_time::time >= p_time
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.bookings b
        WHERE b.driver_id = d.id
          AND b.status IN ('accepted', 'in_progress')
          AND date(b.scheduled_time) = p_date
          AND abs(extract(epoch FROM (b.scheduled_time - (p_date::timestamp + p_time))) / 60) <= 120
      )
  )
  SELECT (jsonb_populate_record(
           NULL::public.drivers,
           jsonb_build_object(
             'id', e.id,
             'first_name', e.first_name,
             'last_name', e.last_name,
             'vehicle_info', e.vehicle_info,
             'status', e.status,
             'created_at', e.created_at,
             'updated_at', e.updated_at,
             'profile_photo_url', e.profile_photo_url,
             'city', e.city,
             'driver_type', e.driver_type,
             'country', e.country
           )
         )).*
  FROM eligible e;
$function$;

-- Aucun appel dans le web ni le mobile ; renvoyait e-mail et téléphone de chaque chauffeur actif
REVOKE ALL ON FUNCTION public.get_available_drivers_improved(date, time without time zone, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_available_drivers_improved(date, time without time zone, text) TO service_role;
