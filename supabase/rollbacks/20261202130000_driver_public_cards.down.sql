-- Retour arrière de 20261202130000_driver_public_cards.sql
-- Supprime la fonction ajoutée. Rien d'autre n'avait été modifié. Le web retombe automatiquement sur l'ancienne
-- requête (drivers.select) quand la fonction est absente ; les apps mobiles qui l'appellent devront faire de même.
DROP FUNCTION IF EXISTS public.get_driver_public_cards(uuid[], date);
