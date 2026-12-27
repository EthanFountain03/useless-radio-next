-- profiles.email was only ever set when a user saved their profile via the
-- editor, so anyone who signed up but never opened it has no email on file
-- and gets silently skipped by send-email. Backfill from auth.users once.
update public.profiles p
set email = u.email
from auth.users u
where p.id = u.id
  and p.email is null
  and u.email is not null;
