/*
  # Commission : prise en compte des colis (locaux et internationaux)

  Jusqu'ici generate_commission_statements ne lisait que les courses de personnes (bookings).
  Elle compte désormais aussi les colis livrés (parcel_quote_requests.status = 'completed', daté par completed_at),
  pour le montant de la proposition acceptée, converti en TND (EUR x eur_to_tnd_rate, TND inchangé).

  - Les 2 courses gratuites sont communes : courses et colis confondus, par ordre chronologique.
  - Premier mois facturé inchangé (billing_start_month = 2026-12-01) : colis de décembre 2026 facturés le 1er janvier 2027.
  - Relevés déjà émis : inchangés.
*/

ALTER TABLE public.commission_settings
  ADD COLUMN IF NOT EXISTS eur_to_tnd_rate numeric(8,4) NOT NULL DEFAULT 3.3;

CREATE OR REPLACE FUNCTION public.generate_commission_statements(p_month date DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  s            public.commission_settings%ROWTYPE;
  v_start      date;
  v_end        date;
  v_from       timestamptz;
  v_to         timestamptz;
  v_due        timestamptz;
  v_count      integer := 0;
  r            RECORD;
  v_ht         numeric(12,3);
  v_vat        numeric(12,3);
BEGIN
  SELECT * INTO s FROM public.commission_settings WHERE id;

  -- Mois facturé : celui fourni, sinon le mois précédent (heure de Tunis)
  v_start := date_trunc('month', COALESCE(p_month, (now() AT TIME ZONE 'Africa/Tunis')::date - interval '1 month'))::date;

  -- Calcul automatique : jamais avant le premier mois facturable
  IF p_month IS NULL AND v_start < date_trunc('month', s.billing_start_month)::date THEN
    RETURN 0;
  END IF;

  v_end   := (v_start + interval '1 month - 1 day')::date;
  v_from  := v_start::timestamp AT TIME ZONE 'Africa/Tunis';
  v_to    := (v_end + 1)::timestamp AT TIME ZONE 'Africa/Tunis';
  -- Échéance : jour J du mois suivant à 23 h 59 min 59 s (Tunis)
  v_due   := ((v_end + s.due_day)::timestamp + time '23:59:59') AT TIME ZONE 'Africa/Tunis';

  FOR r IN
    WITH activity AS (
      -- Courses de personnes terminées
      SELECT b.driver_id,
             b.price_tnd::numeric AS price_tnd,
             COALESCE(b.completion_time, b.scheduled_time) AS done_at,
             b.id::text AS ref
      FROM public.bookings b
      WHERE b.status = 'completed' AND b.driver_id IS NOT NULL
      UNION ALL
      -- Colis livrés (locaux et internationaux) : montant de la proposition acceptée, converti en TND
      SELECT p.driver_id,
             p.price * CASE WHEN rq.currency = 'EUR' THEN s.eur_to_tnd_rate ELSE 1 END AS price_tnd,
             rq.completed_at AS done_at,
             rq.id::text AS ref
      FROM public.parcel_quote_requests rq
      JOIN public.parcel_quote_proposals p ON p.id = rq.accepted_proposal_id
      WHERE rq.status = 'completed' AND rq.completed_at IS NOT NULL
    ),
    ranked AS (
      SELECT a.driver_id, a.price_tnd, a.done_at,
             row_number() OVER (PARTITION BY a.driver_id ORDER BY a.done_at, a.ref) AS rn
      FROM activity a
    )
    SELECT driver_id,
           count(*) FILTER (WHERE rn > s.free_rides)                         AS billable,
           count(*) FILTER (WHERE rn <= s.free_rides)                        AS free_in_month,
           COALESCE(sum(price_tnd) FILTER (WHERE rn > s.free_rides), 0)      AS gross
    FROM ranked
    WHERE done_at >= v_from AND done_at < v_to
    GROUP BY driver_id
    HAVING count(*) FILTER (WHERE rn > s.free_rides) > 0
  LOOP
    CONTINUE WHEN EXISTS (
      SELECT 1 FROM public.driver_commission_statements d
      WHERE d.driver_id = r.driver_id AND d.period_start = v_start
    );

    v_ht  := round(r.gross::numeric * s.rate, 3);
    v_vat := round(v_ht * s.vat_percentage / 100, 3);

    INSERT INTO public.driver_commission_statements (
      driver_id, period_start, period_end, invoice_number,
      rides_count, free_rides_excluded, gross_amount_tnd, rate,
      commission_ht_tnd, vat_percentage, vat_amount_tnd, stamp_tnd, total_ttc_tnd,
      status, due_at
    ) VALUES (
      r.driver_id, v_start, v_end,
      'FC-' || to_char(v_start, 'YYYYMM') || '-' || lpad(nextval('public.commission_invoice_seq')::text, 5, '0'),
      r.billable, r.free_in_month, round(r.gross::numeric, 3), s.rate,
      v_ht, s.vat_percentage, v_vat, s.stamp_tnd, v_ht + v_vat + s.stamp_tnd,
      'due', v_due
    );
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.generate_commission_statements(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_commission_statements(date) TO service_role;
