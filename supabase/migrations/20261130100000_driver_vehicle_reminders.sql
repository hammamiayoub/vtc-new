/*
  # Rappels « véhicule / photo de véhicule » envoyés aux chauffeurs (tri des chauffeurs, tableau de bord admin)

  Chaque envoi d'e-mail est tracé : date, échéance annoncée au chauffeur, administrateur à l'origine.
  Sert à (1) ne pas relancer deux fois la même personne en quelques jours, (2) afficher dans l'admin
  les chauffeurs dont l'échéance est dépassée et qui peuvent être suspendus.

  Lecture : administrateurs uniquement (même test que les autres politiques admin).
  Écriture : uniquement par la fonction Edge send-driver-vehicle-reminder (clé service_role, qui contourne la RLS).
*/

CREATE TABLE IF NOT EXISTS public.driver_vehicle_reminders (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id   uuid NOT NULL REFERENCES public.drivers(id) ON DELETE CASCADE,
  reason      text NOT NULL CHECK (reason IN ('no_vehicle', 'no_photo')),
  deadline    timestamptz NOT NULL,
  sent_at     timestamptz NOT NULL DEFAULT now(),
  sent_by     uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS driver_vehicle_reminders_driver_idx
  ON public.driver_vehicle_reminders (driver_id, sent_at DESC);

ALTER TABLE public.driver_vehicle_reminders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS driver_vehicle_reminders_admin_read ON public.driver_vehicle_reminders;
CREATE POLICY driver_vehicle_reminders_admin_read
  ON public.driver_vehicle_reminders
  FOR SELECT
  TO authenticated
  USING (EXISTS (SELECT 1 FROM public.admin_users WHERE admin_users.id = (SELECT auth.uid())));
