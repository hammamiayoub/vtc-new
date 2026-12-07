-- Retour arrière de 20261207100000_pricing_config_vehicle_extras.sql :
-- restaure admin_save_pricing_grid sans les clés étendues (contrôle MFA conservé) et supprime pricing_validate_extras.
-- Les versions déjà enregistrées avec ces clés restent lisibles ; les clients les ignorent simplement.

CREATE OR REPLACE FUNCTION public.admin_save_pricing_grid(
  p_config   jsonb,
  p_note     text DEFAULT NULL,
  p_activate boolean DEFAULT false
)
RETURNS smallint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_version smallint;
  v_clean   jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.admin_users WHERE id = auth.uid() AND public.admin_mfa_satisfied()) THEN
    RAISE EXCEPTION 'forbidden: réservé aux administrateurs';
  END IF;

  PERFORM public.pricing_validate_config(p_config);

  v_clean := jsonb_build_object(
    'default_pickup_fare_tnd', p_config->'default_pickup_fare_tnd',
    'pickup_tiers', (
      SELECT jsonb_agg(jsonb_build_object('up_to_km', t->'up_to_km', 'fare_tnd', t->'fare_tnd') ORDER BY ord)
      FROM jsonb_array_elements(p_config->'pickup_tiers') WITH ORDINALITY AS x(t, ord)
    ),
    'km_tiers', (
      SELECT jsonb_agg(jsonb_build_object('up_to_km', t->'up_to_km', 'rate_per_km', t->'rate_per_km') ORDER BY ord)
      FROM jsonb_array_elements(p_config->'km_tiers') WITH ORDINALITY AS x(t, ord)
    ),
    'minimum_price_tnd', p_config->'minimum_price_tnd',
    'night_supplement_percent', p_config->'night_supplement_percent',
    'weekend_supplement_percent', p_config->'weekend_supplement_percent',
    'max_supplement_percent', p_config->'max_supplement_percent'
  );

  PERFORM pg_advisory_xact_lock(hashtext('pricing_config_version'));

  SELECT COALESCE(MAX(version), 0) + 1 INTO v_version FROM public.pricing_config;

  INSERT INTO public.pricing_config (version, is_active, config, note, created_by)
  VALUES (v_version, false, v_clean, NULLIF(left(btrim(COALESCE(p_note, '')), 200), ''), auth.uid());

  IF p_activate THEN
    UPDATE public.pricing_config SET is_active = false WHERE is_active;
    UPDATE public.pricing_config SET is_active = true WHERE version = v_version;
  END IF;

  RETURN v_version;
END;
$$;

DROP FUNCTION IF EXISTS public.pricing_validate_extras(jsonb);
