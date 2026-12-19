INSERT INTO villages (name, zone, factor)
SELECT 'Demo Village ' || lpad(i::text, 2, '0'),
       (ARRAY['SAN','DEP','MHO','HAT','RAU'])[1 + (i - 1) / 8],
       CASE WHEN i = 1 THEN 0.625 END
FROM generate_series(1, 40) AS i
ON CONFLICT (name) DO NOTHING;

-- Reserve an identifiable set of synthetic contacts for the intake and rush demos.
INSERT INTO farmers (name, phone, village_id)
SELECT 'Demo Farmer ' || lpad(i::text, 2, '0'), '00000000' || lpad(i::text, 2, '0'), v.id
FROM generate_series(1, 20) AS i
JOIN villages v ON v.name = 'Demo Village ' || lpad(i::text, 2, '0')
WHERE NOT EXISTS (
  SELECT 1 FROM farmers f
  WHERE f.phone = '00000000' || lpad(i::text, 2, '0')
    AND f.name = 'Demo Farmer ' || lpad(i::text, 2, '0')
    AND f.village_id = v.id
);

INSERT INTO fields (farmer_id, village_id, label, input_qty, input_unit, applied_factor, acres, crop)
SELECT f.id, v.id, 'Demo field',
       CASE WHEN i = 1 THEN 12 ELSE 5 END,
       CASE WHEN i = 1 THEN 'BIGHA' ELSE 'ACRE' END,
       CASE WHEN i = 1 THEN 0.625 ELSE 1 END,
       CASE WHEN i = 1 THEN 7.5 ELSE 5 END,
       'Soybean'
FROM generate_series(1, 20) AS i
JOIN villages v ON v.name = 'Demo Village ' || lpad(i::text, 2, '0')
JOIN farmers f ON f.village_id = v.id AND f.phone = '00000000' || lpad(i::text, 2, '0')
  AND f.name = 'Demo Farmer ' || lpad(i::text, 2, '0')
WHERE NOT EXISTS (
  SELECT 1 FROM fields p WHERE p.farmer_id = f.id AND p.label = 'Demo field'
);
