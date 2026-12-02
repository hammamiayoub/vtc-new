-- Remet guard_parcel_request_columns dans son état d'avant (voir 20261124100000_security_hardening.sql)
DROP TRIGGER IF EXISTS trigger_close_parcel_proposals_on_cancel ON public.parcel_quote_requests;
DROP FUNCTION IF EXISTS public.close_parcel_proposals_on_cancel();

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
    IF NEW.status IS DISTINCT FROM 'pending' OR NEW.accepted_proposal_id IS NOT NULL THEN
      RAISE EXCEPTION 'forbidden_parcel_status: une demande démarre « pending ».' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.accepted_proposal_id IS DISTINCT FROM OLD.accepted_proposal_id
     OR NEW.client_id IS DISTINCT FROM OLD.client_id
     OR NEW.service_scope IS DISTINCT FROM OLD.service_scope
     OR NEW.direction IS DISTINCT FROM OLD.direction THEN
    RAISE EXCEPTION 'forbidden_parcel_columns: colonne non modifiable.' USING ERRCODE = '42501';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'cancelled' THEN
    RAISE EXCEPTION 'forbidden_parcel_status: seule l''annulation est autorisée directement.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$;

ALTER TABLE public.parcel_quote_requests
  DROP COLUMN IF EXISTS hidden_by_client_at,
  DROP COLUMN IF EXISTS cancelled_at,
  DROP COLUMN IF EXISTS cancellation_notified_at;
