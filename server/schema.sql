-- Nelson Marine Databasin. Ids are the ones the Sheet already uses (b12, t4f0..., pt...),
-- so a record is the same record on both sides.
create extension if not exists btree_gist;

-- ---------- people ----------
create table employee (
  id serial primary key, name text not null unique, role text not null default 'tech',
  active boolean not null default true, erp_employee_id text
);
create table labor_cost (              -- office only
  id serial primary key, employee_id int references employee, from_date date not null, cost_per_hour numeric not null
);
create table paid_hours (employee_id int not null references employee, week_ending date not null, hours numeric not null, primary key (employee_id, week_ending));
create table shift (id serial primary key, employee_id int not null references employee, clock_in timestamptz not null, clock_out timestamptz);

-- ---------- customers and boats ----------
create table customer (
  id text primary key, display_name text not null default '', from_yard text, erp_customer_id text, deleted_at timestamptz
);
create table customer_contact (        -- office only, never sent to the crew's screens
  customer_id text primary key references customer, phone text, phone_type text, email text, address text
);
create table boat (
  id text primary key, boat_name text not null default '', model text not null default '', make text, year int,
  loa_text text not null default '', loa_ft numeric, beam_ft numeric, hin text, registration text,
  thumbnail_photo_id text, engine_name text, current_work_order_id text,
  land_place text not null default '',         -- where it is when it isn't in a slip, as last reported
  added_by int references employee, added_at timestamptz, checked_at timestamptz,
  merged_into text references boat, deleted_at timestamptz
);
create table boat_owner (
  id serial primary key, boat_id text not null references boat, customer_id text not null references customer,
  from_at timestamptz not null, to_at timestamptz, check (to_at is null or to_at >= from_at)
);
create unique index boat_one_owner on boat_owner (boat_id) where to_at is null;
create table boat_engine (
  boat_id text not null references boat, position int not null, name text, serial text, year text, details jsonb not null,
  primary key (boat_id, position)
);
create table engine_hours (
  id serial primary key, boat_id text not null references boat, position int not null, hours numeric not null, read_at timestamptz not null
);

-- ---------- places ----------
create table pier (id text primary key, label text, type text, dir text, row int, col int, count int, height int);
create table spot (
  id text primary key, kind text not null, label text, grid_row text, grid_col text, max_loa_ft numeric,
  out_of_order boolean not null default false, deleted_at timestamptz
);
create table boat_location (
  id bigserial primary key, boat_id text not null references boat, spot_id text not null references spot,
  from_at timestamptz not null, to_at timestamptz, moved_by int references employee, check (to_at is null or to_at >= from_at),
  exclude using gist (boat_id with =, tstzrange(from_at, to_at) with &&)
);
create unique index boat_one_place on boat_location (boat_id) where to_at is null;
create table boat_move (               -- each move as it was reported, never changed
  n bigserial, id text primary key, boat_id text not null, place text, type text, slip_id text, employee_id int references employee, moved_at timestamptz, recorded_at timestamptz
);

-- ---------- jobs ----------
create table job_type (id serial primary key, name text not null unique, category text, default_billing_basis text, erp_item_code text, active boolean not null default true);
create table work_order (
  id text primary key, boat_id text references boat, customer_id text references customer, number text, title text,
  opened_at timestamptz not null, promised_on date, work_done_at timestamptz, billed_at timestamptz, billed_before timestamptz,
  was_current boolean not null default false, closed_at timestamptz, created_by int references employee
);
create index on work_order (boat_id);
create table work_order_status (
  id bigserial primary key, work_order_id text not null references work_order, status text not null, waiting_on text,
  from_at timestamptz not null, to_at timestamptz,
  check (waiting_on is null or waiting_on in ('parts', 'customer', 'weather', 'lift', 'other'))
);
create unique index wo_one_status on work_order_status (work_order_id) where to_at is null;
create table estimate (
  id text primary key, work_order_id text references work_order, qb_ref text, erp_quotation_id text, customer_text text,
  sent_on text, status text not null, decided_on date, decline_reason text, imported_at timestamptz
);
create table estimate_line (
  id serial primary key, estimate_id text not null references estimate on delete cascade, line int not null, job_type_id int references job_type,
  description text not null, hours numeric, qty numeric, amount numeric, bill_mode text, raw jsonb
);
create table task (
  id text primary key, boat_id text not null, work_order_id text references work_order, name text not null default '', status text not null default 'pending',
  note text not null default '', sort_order int, billing_basis text not null default 'timed', priority int, est_minutes numeric,
  source text not null default 'mobile', created_by int references employee, created_at timestamptz,
  earlier_ms bigint not null default 0,        -- time from before each person had their own clock
  base_status text not null default 'pending', -- how it stood when it was loaded or added
  no_name_ms bigint not null default 0, no_name_since timestamptz,  -- time nobody put their name to
  adjust_ms bigint not null default 0,         -- office corrections that no single clock explains
  recorded jsonb,                              -- its line on the time sheet: who, when, minutes, as finished or as the office typed it
  lost_clock boolean not null default false,   -- taken off the list while a clock was running
  completed_at timestamptz, completed_by int references employee, archived_at timestamptz, deleted_at timestamptz,
  estimate_line_id int references estimate_line, redo_of text references task, hours_only boolean not null default false
);
create index on task (boat_id);
create index on task (work_order_id);
create table task_service (task_id text not null references task, job_type_id int not null references job_type, primary key (task_id, job_type_id));
create table task_person (task_id text not null references task, employee_id int not null references employee, done_at timestamptz, primary key (task_id, employee_id));

-- ---------- time ----------
-- Every tap, kept for good. time_segment is worked out from these, in the order
-- they were tapped, whatever order they arrived in.
create table tap (
  id bigserial primary key, op_id text unique, kind text not null, task_id text not null references task, employee_id int references employee,
  tapped_at timestamptz not null, received_at timestamptz not null, device text, payload jsonb not null default '{}'
);
create index on tap (task_id);
create table time_segment (
  id bigserial primary key, sheet_id text, task_id text not null references task, employee_id int not null references employee,
  started_at timestamptz not null, ended_at timestamptz, source text not null default 'tap', -- tap, typed, import, corrected
  check (ended_at is null or ended_at >= started_at),
  exclude using gist (employee_id with =, tstzrange(started_at, ended_at) with &&) where (source = 'tap')
);
create unique index one_clock on time_segment (employee_id) where ended_at is null and source <> 'corrected';
create index on time_segment (task_id);
create table time_correction (         -- the office's fixes, put back on after every rebuild
  id bigserial primary key, task_id text not null references task,
  segment_start timestamptz, segment_employee int references employee,  -- which clock; blank means the whole job
  new_employee int references employee, new_start timestamptz, new_end timestamptz, removed boolean not null default false,
  adjust_ms bigint not null default 0, old_total_ms bigint, new_total_ms bigint, reason text, made_by text not null, made_at timestamptz not null
);

-- ---------- parts ----------
create table part (
  id serial primary key, key text not null, name text not null default '', number text not null default '', usual_supplier text not null default '',
  uom text not null default '', in_stock numeric not null default 0, link text not null default '', cost numeric, list_price numeric,
  listed boolean not null default false,       -- shown in the inventory
  erp_item_code text, merged_into int references part, updated_at timestamptz
);
create unique index part_key on part (key) where merged_into is null;
create table part_code (id serial, part_id int not null references part, code text not null, supplier text, primary key (part_id, code));
create table part_price (
  n bigserial, id text primary key, part_id int not null references part, name text, number text, supplier text not null default '', kind text not null default 'cost',
  price numeric not null, at timestamptz not null, employee_id int references employee, order_id text, check (kind in ('cost', 'list'))
);
create table part_markup (             -- office only; blank until the percentages are chosen
  id serial primary key, cost_from numeric not null, cost_to numeric, markup_percent numeric not null, from_date date not null
);
create table part_order (
  n bigserial, id text primary key, part_id int references part, status text not null, name text, number text, supplier text, qty numeric, uom text, unit_cost numeric, link text,
  boat_id text, task_id text, requested_by int references employee, requested_at timestamptz, ordered_by int references employee, ordered_at timestamptz,
  received_by int references employee, received_at timestamptz, used_by int references employee, used_at timestamptz, part_usage_id text
);
create table part_usage (
  n bigserial, id text primary key, part_id int references part, task_id text, boat_id text, work_order_id text references work_order, name text, number text, supplier text,
  qty_text text not null default '', qty numeric, uom text, unit_cost numeric, unit_price numeric, price_changed_by int references employee, billable boolean not null default true,
  from_stock numeric not null default 0, barcode text, logged_by int references employee, logged_at timestamptz, deleted_at timestamptz
);
create index on part_usage (task_id);
create table stock_move (
  n bigserial, id text primary key, part_id int not null references part, at timestamptz not null, why text not null, before numeric not null, after numeric not null, uom text,
  employee_id int references employee, supplier text, boat_id text, task_id text, note text
);
create table part_merge (
  id text primary key, at timestamptz, employee_id int references employee, from_name text, from_number text, to_name text, to_key text, undone_at timestamptz, details jsonb not null
);

-- ---------- billing ----------
create table billed_line (             -- what was on each bill, so time added later shows up as unbilled
  id bigserial primary key, work_order_id text not null references work_order, task_id text references task, part_usage_id text references part_usage,
  what text not null, qty numeric, amount numeric, approved_by int references employee, billed_at timestamptz not null, invoice_ref text, voided_at timestamptz
);
create table invoice_link (
  id serial primary key, work_order_id text not null references work_order, erp_invoice_id text, posted_on date, total numeric, outstanding numeric, paid_on date, synced_at timestamptz
);

-- ---------- records ----------
create table photo (
  id text primary key, boat_id text, task_id text, work_order_id text references work_order, drive_file_id text, storage_key text, caption text, taken_by int references employee, taken_at timestamptz, deleted_at timestamptz
);
create table boat_note (id text primary key, boat_id text, task_id text, text text, employee_id int references employee, at timestamptz, pinned boolean not null default false, deleted_at timestamptz);
create table audit_event (
  id bigserial primary key, sheet_id text, at timestamptz not null, who text, employee_id int references employee, action text not null, entity_id text, op_id text, detail jsonb
);
create index on audit_event (op_id);

-- ---------- following the Sheet ----------
create table sync_state (key text primary key, value text);
create table op_seen (op_id text primary key, seq int not null, at timestamptz not null);  -- kept for good, so a tap sent twice never counts twice
create table sync_problem (id serial primary key, at timestamptz not null default now(), seq int, kind text not null, detail text not null, entity_id text);
create table check_run (id serial primary key, at timestamptz not null default now(), seq int, result text not null, differences jsonb not null, explained jsonb not null, counts jsonb not null, sent boolean not null default false);

-- How much time a job has, and how much of it hasn't been billed.
create view task_time as
  select t.id as task_id, t.earlier_ms + t.no_name_ms + t.adjust_ms + coalesce(sum(extract(epoch from s.ended_at - s.started_at) * 1000), 0)::bigint as ms
  from task t left join time_segment s on s.task_id = t.id and s.ended_at is not null group by t.id;
create view unbilled_time as
  select t.id as task_id, t.boat_id, w.number, round(tt.ms / 3600000.0, 2) as worked,
    coalesce((select sum(qty) from billed_line b where b.task_id = t.id and b.what = 'labor' and b.voided_at is null), 0) as billed
  from task t join task_time tt on tt.task_id = t.id left join work_order w on w.id = t.work_order_id where t.deleted_at is null;
