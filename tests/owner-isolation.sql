-- Run in an isolated PostgreSQL fixture with synthetic auth.users and storage.objects only.
begin;
insert into auth.users (id) values ('aaaaaaaa-0000-4000-a000-000000000001'), ('bbbbbbbb-0000-4000-a000-000000000002');
set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-0000-4000-a000-000000000001',true);
insert into public.mistakes(id,user_id,subject,image_path) values ('11111111-0000-4000-a000-000000000001',auth.uid(),'sample',auth.uid()::text || '/fixture.png');
insert into storage.objects(bucket_id,name) values ('mistake-images',auth.uid()::text || '/fixture.png');
select set_config('request.jwt.claim.sub','bbbbbbbb-0000-4000-a000-000000000002',true);
do $$
begin
 if exists(select 1 from public.mistakes) or exists(select 1 from storage.objects) then raise exception 'foreign row visible'; end if;
 begin
  insert into storage.objects(bucket_id,name) values ('mistake-images','aaaaaaaa-0000-4000-a000-000000000001/other.png');
  raise exception 'foreign upload accepted';
 exception when insufficient_privilege then null; end;
 begin
  insert into public.variant_attempts(user_id,source_mistake_id,level,question) values(auth.uid(),'11111111-0000-4000-a000-000000000001',1,'sample');
  raise exception 'foreign source accepted';
 exception when foreign_key_violation then null; end;
end $$;
rollback;
