ALTER TABLE nodes ADD COLUMN title_auto INTEGER NOT NULL DEFAULT 1;

UPDATE nodes SET title_auto = CASE
    WHEN kind = 'scene' AND (
        title = ''
        OR title GLOB 'Scene [0-9]*'
        OR title GLOB 'Szene [0-9]*'
        OR title GLOB 'Escena [0-9]*'
        OR title GLOB 'Scène [0-9]*'
    ) THEN 1
    ELSE 0
END;
