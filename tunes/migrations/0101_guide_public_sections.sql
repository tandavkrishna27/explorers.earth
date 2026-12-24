ALTER TABLE public.guide_collection_details
 ADD COLUMN public_sections jsonb NOT NULL DEFAULT '{"transport":true,"stay":true,"tips":true}'::jsonb
 CHECK (jsonb_typeof(public_sections)='object' AND public_sections ?& ARRAY['transport','stay','tips']
   AND (public_sections->>'transport') IN ('true','false')
   AND (public_sections->>'stay') IN ('true','false')
   AND (public_sections->>'tips') IN ('true','false')
   AND (public_sections - ARRAY['transport','stay','tips']::text[])='{}'::jsonb);
