/*
  # Fiches chauffeur « publiques » pour la recherche (phase A du point H3 de l'audit du 2026-12-02)

  ADDITIF : ne retire ni ne modifie rien. Les apps actuelles (web, Android, iOS) continuent de fonctionner.
  Retour arrière : supabase/rollbacks/20261202130000_driver_public_cards.down.sql

  POURQUOI
    Aujourd'hui, tout utilisateur connecté lit TOUTES les colonnes de TOUS les chauffeurs actifs (e-mail, téléphone,
    n° de permis, jeton push…) : politique « clients_can_view_active_drivers » + get_available_drivers, qui renvoie
    SETOF drivers. Un faux compte suffit pour moissonner la base.

    Pour fermer cet accès sans casser la recherche de chauffeurs, les apps doivent d'abord lire les fiches via cette
    fonction (colonnes d'affichage uniquement). La phase B (supabase/deferred/20261209000000_restrict_drivers_read.sql)
    ne sera appliquée qu'une fois les nouvelles versions déployées et la version minimale relevée
    (table app_version_config), car elle casse les anciennes versions.

  FORMAT DE SORTIE
    Reproduit celui de la jointure que les apps utilisent aujourd'hui :
      drivers.select('id, first_name, …, driver_availability(...), vehicles!vehicles_driver_id_fkey(...)')
    -> les colonnes « vehicles » et « driver_availability » sont des tableaux JSON de mêmes champs.

  PÉRIMÈTRE IDENTIQUE À AUJOURD'HUI (aucun changement de comportement de la recherche)
    - chauffeurs ACTIFS uniquement, pour un utilisateur connecté ;
    - véhicules non supprimés ;
    - disponibilités avec is_available = true uniquement : c'est tout ce qu'un client voit aujourd'hui (politique
      « Clients peuvent voir les disponibilités publiques »). Les blocages (is_available = false) restent invisibles.
    - p_date (optionnel) restreint les disponibilités à ce jour : la logique côté app ne regarde que cette date.
*/

CREATE OR REPLACE FUNCTION public.get_driver_public_cards(
  p_ids uuid[] DEFAULT NULL,
  p_date date DEFAULT NULL
)
RETURNS TABLE(
  id uuid,
  first_name text,
  last_name text,
  city text,
  profile_photo_url text,
  vehicle_info jsonb,
  status text,
  created_at timestamp with time zone,
  updated_at timestamp with time zone,
  vehicles jsonb,
  driver_availability jsonb
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    d.id, d.first_name, d.last_name, d.city, d.profile_photo_url, d.vehicle_info,
    d.status, d.created_at, d.updated_at,
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', v.id, 'make', v.make, 'model', v.model, 'year', v.year, 'color', v.color,
        'license_plate', v.license_plate, 'seats', v.seats, 'type', v.type,
        'photo_url', v.photo_url, 'is_primary', v.is_primary, 'is_vip', v.is_vip))
      FROM public.vehicles v
      WHERE v.driver_id = d.id AND v.deleted_at IS NULL
    ), '[]'::jsonb) AS vehicles,
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'date', a.date, 'start_time', a.start_time, 'end_time', a.end_time,
        'is_available', a.is_available, 'vehicle_id', a.vehicle_id))
      FROM public.driver_availability a
      WHERE a.driver_id = d.id
        AND a.is_available = true
        AND (p_date IS NULL OR a.date = p_date)
    ), '[]'::jsonb) AS driver_availability
  FROM public.drivers d
  WHERE auth.uid() IS NOT NULL
    AND d.status = 'active'
    AND (p_ids IS NULL OR d.id = ANY (p_ids))
  LIMIT 1000;
$$;

REVOKE ALL ON FUNCTION public.get_driver_public_cards(uuid[], date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_driver_public_cards(uuid[], date) TO authenticated, service_role;
