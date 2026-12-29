-- La base de datos pasa a Supabase, que puede publicar el esquema public en una API. La app no la
-- usa: se conecta como dueña de las tablas y RLS no la limita. Con RLS activado y sin políticas,
-- nadie que entre por esa API ve ni cambia nada. Las tablas nuevas tienen que activarlo en su migración.
DO $$
DECLARE
    tabla regclass;
BEGIN
    FOR tabla IN
        SELECT c.oid::regclass
        FROM pg_class c
        WHERE c.relnamespace = current_schema()::regnamespace AND c.relkind = 'r' AND NOT c.relrowsecurity
    LOOP
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tabla);
    END LOOP;
END
$$;
