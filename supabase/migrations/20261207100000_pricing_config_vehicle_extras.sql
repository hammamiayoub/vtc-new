/*
  # Grille tarifaire : multiplicateurs véhicule, longue distance et distance minimale pilotés par l'administration

  Étend le JSON de pricing_config (rétro-compatible : les versions existantes, sans ces clés, restent valides et
  les applications retombent sur leurs valeurs embarquées pour toute clé absente).

  Nouvelles clés OPTIONNELLES de config :
    vehicle_multipliers        {"minibus": 3.125, "bus": 4.375, ...}   coefficient par type de véhicule (0,5 à 20)
    long_range                 {"vehicle_types": ["van","minibus","bus"],
                                "search_radius_km": 150,               rayon de recherche chauffeur
                                "approach_tranche_km": 50,             tranche d'approche chauffeur -> départ
                                "approach_tranche_tnd": 30}            supplément fixe par tranche atteinte
    min_non_taxi_one_way_km    20                                      distance aller minimale facturée (hors taxi)

  - pricing_validate_extras : validation de ces clés (appelée par admin_save_pricing_grid ; pricing_validate_config
    n'est pas modifiée).
  - admin_save_pricing_grid : repart de la version DÉPLOYÉE (contrôle MFA admin_mfa_satisfied conservé) et
    conserve ces clés dans la configuration normalisée.

  Aucun changement de table. Retour arrière : supabase/rollbacks/20261207100000_pricing_config_vehicle_extras.down.sql
*/

CREATE OR REPLACE FUNCTION public.pricing_validate_extras(p_config jsonb)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_key   text;
  v_val   jsonb;
  v_lr    jsonb;
  v_elem  jsonb;
  v_count int;
BEGIN
  -- Coefficients par type de véhicule
  IF p_config ? 'vehicle_multipliers' THEN
    IF jsonb_typeof(p_config->'vehicle_multipliers') IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Configuration invalide : vehicle_multipliers doit être un objet';
    END IF;
    SELECT count(*) INTO v_count FROM jsonb_object_keys(p_config->'vehicle_multipliers');
    IF v_count > 30 THEN
      RAISE EXCEPTION 'Configuration invalide : vehicle_multipliers contient trop de types (30 maximum)';
    END IF;
    FOR v_key, v_val IN SELECT * FROM jsonb_each(p_config->'vehicle_multipliers') LOOP
      IF v_key !~ '^[a-z][a-z_]{1,29}$' THEN
        RAISE EXCEPTION 'Configuration invalide : type de véhicule « % » incorrect', v_key;
      END IF;
      IF jsonb_typeof(v_val) IS DISTINCT FROM 'number'
         OR (v_val #>> '{}')::numeric < 0.5 OR (v_val #>> '{}')::numeric > 20 THEN
        RAISE EXCEPTION 'Configuration invalide : le coefficient de % doit être un nombre entre 0,5 et 20', v_key;
      END IF;
    END LOOP;
  END IF;

  -- Longue distance (van / minibus / bus)
  IF p_config ? 'long_range' THEN
    v_lr := p_config->'long_range';
    IF jsonb_typeof(v_lr) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Configuration invalide : long_range doit être un objet';
    END IF;
    IF jsonb_typeof(v_lr->'vehicle_types') IS DISTINCT FROM 'array'
       OR jsonb_array_length(v_lr->'vehicle_types') > 30 THEN
      RAISE EXCEPTION 'Configuration invalide : long_range.vehicle_types doit être une liste (30 types maximum)';
    END IF;
    FOR v_elem IN SELECT * FROM jsonb_array_elements(v_lr->'vehicle_types') LOOP
      IF jsonb_typeof(v_elem) IS DISTINCT FROM 'string' OR (v_elem #>> '{}') !~ '^[a-z][a-z_]{1,29}$' THEN
        RAISE EXCEPTION 'Configuration invalide : long_range.vehicle_types contient un type incorrect';
      END IF;
    END LOOP;

    FOR v_key, v_val IN
      SELECT t.k, v_lr->t.k FROM (VALUES
        ('search_radius_km'), ('approach_tranche_km'), ('approach_tranche_tnd')
      ) AS t(k)
    LOOP
      IF jsonb_typeof(v_val) IS DISTINCT FROM 'number' THEN
        RAISE EXCEPTION 'Configuration invalide : long_range.% doit être un nombre', v_key;
      END IF;
    END LOOP;
    IF (v_lr->>'search_radius_km')::numeric < 1 OR (v_lr->>'search_radius_km')::numeric > 500 THEN
      RAISE EXCEPTION 'Configuration invalide : long_range.search_radius_km doit être compris entre 1 et 500';
    END IF;
    IF (v_lr->>'approach_tranche_km')::numeric < 1 OR (v_lr->>'approach_tranche_km')::numeric > 500 THEN
      RAISE EXCEPTION 'Configuration invalide : long_range.approach_tranche_km doit être compris entre 1 et 500';
    END IF;
    IF (v_lr->>'approach_tranche_tnd')::numeric < 0 OR (v_lr->>'approach_tranche_tnd')::numeric > 500 THEN
      RAISE EXCEPTION 'Configuration invalide : long_range.approach_tranche_tnd doit être compris entre 0 et 500';
    END IF;
  END IF;

  -- Distance aller minimale facturée (hors taxi)
  IF p_config ? 'min_non_taxi_one_way_km' THEN
    IF jsonb_typeof(p_config->'min_non_taxi_one_way_km') IS DISTINCT FROM 'number'
       OR (p_config->>'min_non_taxi_one_way_km')::numeric < 0
       OR (p_config->>'min_non_taxi_one_way_km')::numeric > 200 THEN
      RAISE EXCEPTION 'Configuration invalide : min_non_taxi_one_way_km doit être un nombre entre 0 et 200';
    END IF;
  END IF;
END;
$$;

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
  PERFORM public.pricing_validate_extras(p_config);

  -- On ne conserve que les clés connues, sous une forme normalisée.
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

  IF p_config ? 'vehicle_multipliers' THEN
    v_clean := v_clean || jsonb_build_object('vehicle_multipliers', p_config->'vehicle_multipliers');
  END IF;
  IF p_config ? 'long_range' THEN
    v_clean := v_clean || jsonb_build_object('long_range', jsonb_build_object(
      'vehicle_types', p_config->'long_range'->'vehicle_types',
      'search_radius_km', p_config->'long_range'->'search_radius_km',
      'approach_tranche_km', p_config->'long_range'->'approach_tranche_km',
      'approach_tranche_tnd', p_config->'long_range'->'approach_tranche_tnd'
    ));
  END IF;
  IF p_config ? 'min_non_taxi_one_way_km' THEN
    v_clean := v_clean || jsonb_build_object('min_non_taxi_one_way_km', p_config->'min_non_taxi_one_way_km');
  END IF;

  -- Deux enregistrements simultanés ne doivent pas obtenir le même numéro.
  PERFORM pg_advisory_xact_lock(hashtext('pricing_config_version'));

  SELECT COALESCE(MAX(version), 0) + 1 INTO v_version FROM public.pricing_config;

  INSERT INTO public.pricing_config (version, is_active, config, note, created_by)
  VALUES (v_version, false, v_clean, NULLIF(left(btrim(COALESCE(p_note, '')), 200), ''), auth.uid());

  IF p_activate THEN
    -- Index unique : une seule grille active. On désactive avant d'activer.
    UPDATE public.pricing_config SET is_active = false WHERE is_active;
    UPDATE public.pricing_config SET is_active = true WHERE version = v_version;
  END IF;

  RETURN v_version;
END;
$$;

REVOKE ALL ON FUNCTION public.pricing_validate_extras(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_save_pricing_grid(jsonb, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_pricing_grid(jsonb, text, boolean) TO authenticated;
