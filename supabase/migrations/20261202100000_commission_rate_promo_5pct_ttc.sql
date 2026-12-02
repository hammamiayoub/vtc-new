-- Promotion : commission ramenée à ~5 % TTC (TVA 19 % comprise) pour attirer les chauffeurs.
-- 0.0420 x 1.19 = 4,998 % TTC (la colonne rate est en numeric(5,4)). À remonter plus tard
-- (remettre 0.10 : voir supabase/rollbacks/20261202100000_commission_rate_promo_5pct_ttc.down.sql).
-- N'affecte que les relevés générés ensuite : les relevés déjà émis gardent leur taux.
UPDATE public.commission_settings
SET rate = 0.0420, updated_at = now()
WHERE id;
