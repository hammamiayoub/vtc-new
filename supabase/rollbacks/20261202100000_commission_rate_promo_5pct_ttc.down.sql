UPDATE public.commission_settings
SET rate = 0.10, updated_at = now()
WHERE id;
