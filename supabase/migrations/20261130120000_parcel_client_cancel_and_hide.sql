/*
  # Colis : annulation par le client (règle des 24 h) et masquage des demandes

  Règles appliquées côté base (le client ne peut pas les contourner en appelant l'API directement) :

  1. Annulation (status -> 'cancelled') par le client :
       - depuis 'pending' ou 'quoted' : toujours possible ;
       - depuis 'accepted' : possible jusqu'à 24 h avant la date souhaitée. desired_date est une date sans heure :
         on compte donc à partir du début de ce jour, heure de Tunis (limite = veille 00:00 à Tunis) ;
       - depuis 'completed', 'expired' ou 'cancelled' : refusée (avant : acceptée, sans contrôle de l'ancien statut).
     L'heure d'annulation est enregistrée (cancelled_at).
  2. Masquage (hidden_by_client_at) : le client retire une demande de sa liste, sans suppression en base.
     Autorisé uniquement pour une demande 'cancelled' ou 'expired', une seule fois, sans retour arrière.
     L'historique reste intact pour l'administration et pour les litiges.
  3. À l'annulation, les offres encore « sent » passent à « rejected » (même logique que lors d'une acceptation).
  4. cancellation_notified_at : posée par la fonction Edge notify-parcel-cancellation après l'envoi des
     notifications (évite un second envoi). Non modifiable par le client.

  Inchangé : le remboursement de la course du transporteur (trigger_refund_driver_ride_on_parcel_cancellation)
  continue de s'appliquer quand une demande acceptée est annulée par le client.

  Retour arrière : supabase/rollbacks/20261130120000_parcel_client_cancel_and_hide.down.sql
*/

ALTER TABLE public.parcel_quote_requests
  ADD COLUMN IF NOT EXISTS hidden_by_client_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancellation_notified_at timestamptz;

CREATE OR REPLACE FUNCTION public.guard_parcel_request_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.admin_users WHERE id = auth.uid()) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'pending' OR NEW.accepted_proposal_id IS NOT NULL
       OR NEW.hidden_by_client_at IS NOT NULL OR NEW.cancelled_at IS NOT NULL
       OR NEW.cancellation_notified_at IS NOT NULL THEN
      RAISE EXCEPTION 'forbidden_parcel_status: une demande démarre « pending ».' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- L'acceptation et la clôture passent par accept_parcel_proposal / complete_parcel_delivery
  IF NEW.accepted_proposal_id IS DISTINCT FROM OLD.accepted_proposal_id
     OR NEW.client_id IS DISTINCT FROM OLD.client_id
     OR NEW.service_scope IS DISTINCT FROM OLD.service_scope
     OR NEW.direction IS DISTINCT FROM OLD.direction
     OR NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at
     OR NEW.cancellation_notified_at IS DISTINCT FROM OLD.cancellation_notified_at THEN
    RAISE EXCEPTION 'forbidden_parcel_columns: colonne non modifiable.' USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status <> 'cancelled' THEN
      RAISE EXCEPTION 'forbidden_parcel_status: seule l''annulation est autorisée directement.'
        USING ERRCODE = '42501';
    END IF;
    IF OLD.status NOT IN ('pending', 'quoted', 'accepted') THEN
      RAISE EXCEPTION 'parcel_not_cancellable: cette demande ne peut plus être annulée (statut %).', OLD.status
        USING ERRCODE = '42501';
    END IF;
    IF OLD.status = 'accepted'
       AND now() > ((OLD.desired_date::timestamp AT TIME ZONE 'Africa/Tunis') - interval '24 hours') THEN
      RAISE EXCEPTION 'parcel_cancel_too_late: annulation impossible moins de 24 h avant la date souhaitée.'
        USING ERRCODE = '42501';
    END IF;
    NEW.cancelled_at := now();
  END IF;

  IF NEW.hidden_by_client_at IS DISTINCT FROM OLD.hidden_by_client_at THEN
    IF OLD.hidden_by_client_at IS NOT NULL
       OR NEW.hidden_by_client_at IS NULL
       OR NEW.status NOT IN ('cancelled', 'expired') THEN
      RAISE EXCEPTION 'forbidden_parcel_hide: seule une demande annulée ou expirée peut être retirée de la liste.'
        USING ERRCODE = '42501';
    END IF;
    NEW.hidden_by_client_at := now(); -- horodatage serveur, pas celui du client
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.close_parcel_proposals_on_cancel()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.parcel_quote_proposals
  SET status = 'rejected'
  WHERE request_id = NEW.id AND status = 'sent';
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.close_parcel_proposals_on_cancel() FROM PUBLIC;

DROP TRIGGER IF EXISTS trigger_close_parcel_proposals_on_cancel ON public.parcel_quote_requests;
CREATE TRIGGER trigger_close_parcel_proposals_on_cancel
  AFTER UPDATE OF status ON public.parcel_quote_requests
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'cancelled')
  EXECUTE FUNCTION public.close_parcel_proposals_on_cancel();
