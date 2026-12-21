ALTER TABLE books ADD COLUMN copyright TEXT NOT NULL DEFAULT '';

UPDATE books
SET copyright = COALESCE(
    (SELECT TRIM(CAST(json_extract(field.value, '$.value') AS TEXT))
     FROM json_each(books.publishing, '$.fountainTitlePage') AS field
     WHERE lower(TRIM(CAST(json_extract(field.value, '$.key') AS TEXT))) = 'copyright'
     LIMIT 1),
    ''
)
WHERE json_valid(publishing);

UPDATE books
SET publishing = json_set(
    publishing,
    '$.fountainTitlePage',
    json((
        SELECT COALESCE(json_group_array(json(value)), '[]')
        FROM json_each(books.publishing, '$.fountainTitlePage')
        WHERE lower(TRIM(CAST(json_extract(value, '$.key') AS TEXT))) <> 'copyright'
    ))
)
WHERE json_valid(publishing)
  AND json_type(publishing, '$.fountainTitlePage') = 'array'
  AND EXISTS (
      SELECT 1 FROM json_each(books.publishing, '$.fountainTitlePage')
      WHERE lower(TRIM(CAST(json_extract(value, '$.key') AS TEXT))) = 'copyright'
  );
