ALTER TABLE public.guide_collection_details
 ADD COLUMN related_post_url text
 CHECK (related_post_url IS NULL OR (length(related_post_url) BETWEEN 9 AND 2048 AND related_post_url ~* '^https://'));
