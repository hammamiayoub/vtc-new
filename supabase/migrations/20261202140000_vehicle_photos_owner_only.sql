/*
  # Photos de véhicule : un chauffeur ne modifie / supprime que SES fichiers (audit du 2026-12-02, point H1)

  Avant : les politiques UPDATE et DELETE du bucket « vehicle-photos » vérifiaient seulement « l'utilisateur est un
  chauffeur » et que le fichier est sous vehicles/. N'importe quel chauffeur pouvait donc écraser ou supprimer la
  photo de véhicule de n'importe quel autre chauffeur.

  Maintenant : le nom du fichier doit contenir l'identifiant du chauffeur connecté OU celui d'un de ses véhicules.
  Les noms existants respectent déjà ce format :
    - web     : vehicles/vehicle-<id chauffeur OU id véhicule>-<horodatage>.<ext>
    - mobile  : vehicles/vehicle_<id chauffeur>_<horodatage>.jpg
  La politique d'envoi (INSERT) et la lecture publique ne changent pas : aucune app n'est affectée.

  Limite connue : un fichier ancien dont le nom ne contient ni l'id du chauffeur ni celui d'un véhicule qu'il possède
  ne pourra plus être supprimé par le chauffeur (l'admin garde l'accès via le tableau de bord Supabase).

  Retour arrière : supabase/rollbacks/20261202140000_vehicle_photos_owner_only.down.sql
*/

DROP POLICY IF EXISTS "Chauffeurs peuvent mettre à jour leurs photos de véhicule" ON storage.objects;
DROP POLICY IF EXISTS "Chauffeurs peuvent supprimer leurs photos de véhicule" ON storage.objects;

CREATE POLICY "Chauffeurs peuvent mettre à jour leurs photos de véhicule" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'vehicle-photos'
    AND (storage.foldername(name))[1] = 'vehicles'
    AND (
      strpos(name, (SELECT auth.uid())::text) > 0
      OR EXISTS (
        SELECT 1 FROM public.vehicles v
        WHERE v.driver_id = (SELECT auth.uid()) AND strpos(name, v.id::text) > 0
      )
    )
  )
  WITH CHECK (
    bucket_id = 'vehicle-photos'
    AND (storage.foldername(name))[1] = 'vehicles'
    AND (
      strpos(name, (SELECT auth.uid())::text) > 0
      OR EXISTS (
        SELECT 1 FROM public.vehicles v
        WHERE v.driver_id = (SELECT auth.uid()) AND strpos(name, v.id::text) > 0
      )
    )
  );

CREATE POLICY "Chauffeurs peuvent supprimer leurs photos de véhicule" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'vehicle-photos'
    AND (storage.foldername(name))[1] = 'vehicles'
    AND (
      strpos(name, (SELECT auth.uid())::text) > 0
      OR EXISTS (
        SELECT 1 FROM public.vehicles v
        WHERE v.driver_id = (SELECT auth.uid()) AND strpos(name, v.id::text) > 0
      )
    )
  );
