INSERT INTO villages (name, zone, factor, created_at)
SELECT 'Demo Village ' || lpad(i::text, 2, '0'),
       (ARRAY['SAN','DEP','MHO','HAT','RAU'])[1 + (i - 1) / 8],
       CASE WHEN i = 1 THEN 0.625 END,
       current_setting('dharti.demo_start')::timestamptz
FROM generate_series(1, 40) AS i
ON CONFLICT (name) DO NOTHING;

-- Reserve an identifiable set of synthetic contacts for the intake and rush demos.
INSERT INTO farmers (name, phone, village_id, created_at)
SELECT 'Demo Farmer ' || lpad(i::text, 2, '0'), '00000000' || lpad(i::text, 2, '0'), v.id,
       current_setting('dharti.demo_start')::timestamptz
FROM generate_series(1, 20) AS i
JOIN villages v ON v.name = 'Demo Village ' || lpad(i::text, 2, '0')
WHERE NOT EXISTS (
  SELECT 1 FROM farmers f
  WHERE f.phone = '00000000' || lpad(i::text, 2, '0')
    AND f.name = 'Demo Farmer ' || lpad(i::text, 2, '0')
    AND f.village_id = v.id
);

-- Match the original seeded contact even when staff later enter a namesake with the same phone.
INSERT INTO fields (farmer_id, village_id, label, input_qty, input_unit, applied_factor, acres, crop, created_at)
SELECT f.id, v.id, 'Demo field',
       CASE WHEN i = 1 THEN 12 ELSE 5 END,
       CASE WHEN i = 1 THEN 'BIGHA' ELSE 'ACRE' END,
       CASE WHEN i = 1 THEN 0.625 ELSE 1 END,
       CASE WHEN i = 1 THEN 7.5 ELSE 5 END,
       'Soybean', current_setting('dharti.demo_start')::timestamptz
FROM generate_series(1, 20) AS i
JOIN villages v ON v.name = 'Demo Village ' || lpad(i::text, 2, '0')
JOIN LATERAL (
  SELECT id FROM farmers
  WHERE village_id = v.id AND phone = '00000000' || lpad(i::text, 2, '0')
    AND name = 'Demo Farmer ' || lpad(i::text, 2, '0')
  ORDER BY id LIMIT 1
) f ON true
WHERE NOT EXISTS (
  SELECT 1 FROM fields p WHERE p.farmer_id = f.id AND p.label = 'Demo field'
);
