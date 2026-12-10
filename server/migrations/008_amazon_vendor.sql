-- One vendor name for Amazon, so later emails about the same order find its package
UPDATE packages SET vendor = 'Amazon', source_ref = regexp_replace(source_ref, '^amazon[a-z]*:', 'amazon:')
WHERE vendor ILIKE 'amazon%';
