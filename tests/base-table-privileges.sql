-- Verify effective permissions, including permissions inherited from PUBLIC.
do $$
declare
  expected record;
  permission text;
  actual boolean;
begin
  for expected in select * from (values
    ('public.study_sessions', array['SELECT','INSERT']),
    ('public.words', array['SELECT','INSERT','UPDATE','DELETE']),
    ('public.mistakes', array['SELECT','INSERT','UPDATE']),
    ('public.variant_attempts', array['SELECT','INSERT','UPDATE'])
  ) as matrix(relation, allowed)
  loop
    -- Derive all table privilege types from this PostgreSQL version.
    for permission in select privilege_type from aclexplode(acldefault('r', current_user::regrole))
    loop
      if has_table_privilege('anon', expected.relation, permission) then
        raise exception 'unexpected anonymous % on %', permission, expected.relation;
      end if;
      actual := has_table_privilege('authenticated', expected.relation, permission);
      if actual <> (permission = any(expected.allowed))
         or has_table_privilege('authenticated', expected.relation, permission || ' WITH GRANT OPTION') then
        raise exception 'unexpected authenticated % on %', permission, expected.relation;
      end if;
    end loop;
    if not (select relrowsecurity from pg_class where oid = expected.relation::regclass) then
      raise exception 'RLS disabled on %', expected.relation;
    end if;
  end loop;
end $$;
