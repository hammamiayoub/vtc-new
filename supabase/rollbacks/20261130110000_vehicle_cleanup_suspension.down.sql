DROP TRIGGER IF EXISTS trg_auto_lift_vehicle_cleanup_suspension ON public.vehicles;
DROP FUNCTION IF EXISTS public.auto_lift_vehicle_cleanup_suspension();
ALTER TABLE public.account_suspensions DROP COLUMN IF EXISTS kind;
