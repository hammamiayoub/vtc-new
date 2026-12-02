-- Retour arrière de 20261202140000_vehicle_photos_owner_only.sql
-- Rouvre la faille : tout chauffeur peut de nouveau modifier ou supprimer les photos de véhicule des autres.
DROP POLICY IF EXISTS "Chauffeurs peuvent mettre à jour leurs photos de véhicule" ON storage.objects;
DROP POLICY IF EXISTS "Chauffeurs peuvent supprimer leurs photos de véhicule" ON storage.objects;

CREATE POLICY "Chauffeurs peuvent mettre à jour leurs photos de véhicule" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'vehicle-photos' AND (storage.foldername(name))[1] = 'vehicles'
         AND EXISTS (SELECT 1 FROM public.drivers WHERE drivers.id = auth.uid()));

CREATE POLICY "Chauffeurs peuvent supprimer leurs photos de véhicule" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'vehicle-photos' AND (storage.foldername(name))[1] = 'vehicles'
         AND EXISTS (SELECT 1 FROM public.drivers WHERE drivers.id = auth.uid()));
