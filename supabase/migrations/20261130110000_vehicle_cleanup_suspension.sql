/*
  # Suspension « tri des chauffeurs » : connexion autorisée, réactivation automatique

  Une suspension de modération (signalement) bloque la connexion. Une suspension de tri (véhicule absent, sans
  photo ou trop ancien) ne la bloque pas : le chauffeur se connecte, complète son véhicule, et son compte est
  réactivé tout seul, sans passer par l'administrateur.

  1. account_suspensions.kind distingue les deux : 'moderation' (défaut, comportement actuel) ou 'vehicle_cleanup'.
  2. Le trigger ci-dessous lève UNIQUEMENT les suspensions 'vehicle_cleanup' ouvertes, quand le chauffeur a au moins
     un véhicule conforme : non supprimé, avec photo, et année absente ou > 2012 (même seuil que l'écran admin).
     Le statut d'avant la suspension est restauré (à défaut : 'active').
  3. SECURITY DEFINER : la garde protect_driver_status (qui interdit aux chauffeurs de changer leur statut) laisse
     passer les fonctions SECURITY DEFINER, donc un chauffeur ne peut toujours pas se réactiver lui-même
     autrement qu'en rendant son véhicule conforme.

  Retour arrière : voir supabase/rollbacks/20261130110000_vehicle_cleanup_suspension.down.sql
*/

ALTER TABLE public.account_suspensions
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'moderation'
  CHECK (kind IN ('moderation', 'vehicle_cleanup'));

CREATE OR REPLACE FUNCTION public.auto_lift_vehicle_cleanup_suspension()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  s record;
BEGIN
  SELECT id, prev_status INTO s
  FROM public.account_suspensions
  WHERE user_id = NEW.driver_id
    AND role = 'driver'
    AND kind = 'vehicle_cleanup'
    AND lifted_at IS NULL
  ORDER BY created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.vehicles v
    WHERE v.driver_id = NEW.driver_id
      AND v.deleted_at IS NULL
      AND coalesce(btrim(v.photo_url), '') <> ''
      AND (v.year IS NULL OR v.year > 2012)
  ) THEN
    RETURN NEW;
  END IF;

  UPDATE public.drivers
  SET status = CASE WHEN s.prev_status IS NULL OR s.prev_status = 'suspended' THEN 'active' ELSE s.prev_status END
  WHERE id = NEW.driver_id AND status = 'suspended';

  UPDATE public.account_suspensions SET lifted_at = now() WHERE id = s.id;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.auto_lift_vehicle_cleanup_suspension() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_auto_lift_vehicle_cleanup_suspension ON public.vehicles;
CREATE TRIGGER trg_auto_lift_vehicle_cleanup_suspension
  AFTER INSERT OR UPDATE OF photo_url, year, deleted_at ON public.vehicles
  FOR EACH ROW
  EXECUTE FUNCTION public.auto_lift_vehicle_cleanup_suspension();
