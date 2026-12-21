-- Archivar avisos impagos.
--
-- Un aviso que lleva mucho sin pagarse se puede archivar: sale del tablero de
-- avisos, del dashboard y del contador de urgentes, pero sigue apareciendo si se
-- lo busca (marcado como archivado) y se puede desarchivar. No se borra nada:
-- archivar solo completa estas dos columnas, desarchivar las vuelve a null.
--
-- RLS: la tabla ya tiene RLS y sus políticas no cambian; la API escribe con
-- service_role y siempre filtra por organization_id. Las columnas nuevas quedan
-- cubiertas por las mismas políticas de la fila. El trigger de broadcast de
-- policy_notices avisa el cambio por el canal org:<id> como cualquier UPDATE.
--
-- Solo agrega: no hay drop, delete ni reescritura de filas existentes (todas
-- quedan con archived_at null, o sea sin archivar). Aplicar ANTES de desplegar el
-- código que lee estas columnas.

alter table public.policy_notices
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by_user_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'policy_notices_archived_by_user_id_fkey'
      and conrelid = 'public.policy_notices'::regclass
  ) then
    alter table public.policy_notices
      add constraint policy_notices_archived_by_user_id_fkey
      foreign key (archived_by_user_id) references public.user_profiles (id) on delete set null;
  end if;
end $$;

-- Archivado y "quién archivó" van juntos: o están los dos o ninguno.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'policy_notices_archived_consistency'
      and conrelid = 'public.policy_notices'::regclass
  ) then
    alter table public.policy_notices
      add constraint policy_notices_archived_consistency
      check (archived_at is not null or archived_by_user_id is null);
  end if;
end $$;

comment on column public.policy_notices.archived_at is
  'Cuándo se archivó el aviso (impago que se saca del tablero). Null = no archivado.';
comment on column public.policy_notices.archived_by_user_id is
  'Quién archivó el aviso. Null si no está archivado o si el usuario ya no existe.';

-- Los archivados son pocos y se leen por organización.
create index if not exists policy_notices_archived_idx
  on public.policy_notices (organization_id, archived_at)
  where archived_at is not null;

-- PostgREST necesita recargar el esquema para ver las columnas y la FK nueva.
notify pgrst, 'reload schema';
