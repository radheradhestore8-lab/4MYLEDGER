-- SAFE Supabase persistence for Radhe Radhe Ledger.
-- This uses a separate JSONB document for live app changes.
-- The five imported normalized tables are READ-ONLY baseline/backup data for this app.
-- No table-clearing statements are used.

CREATE TABLE IF NOT EXISTS public.ledger_documents (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id),
  data jsonb NOT NULL,
  version bigint NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.ledger_documents ENABLE ROW LEVEL SECURITY;

CREATE POLICY owner_ledger_documents ON public.ledger_documents
FOR ALL TO authenticated
USING (user_id = (SELECT auth.uid()))
WITH CHECK (user_id = (SELECT auth.uid()));

GRANT SELECT, INSERT, UPDATE ON public.ledger_documents TO authenticated;

CREATE OR REPLACE FUNCTION public.get_ledger_snapshot()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_ledger jsonb := '{}'::jsonb;
  v_bin_customers jsonb := '[]'::jsonb;
  v_bin_transactions jsonb := '[]'::jsonb;
  v_customer record;
  v_phones jsonb;
  v_transactions jsonb;
  v_saved_data jsonb;
  v_saved_version bigint;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;

  -- If the live document already exists, always return it.
  SELECT data, version INTO v_saved_data, v_saved_version
  FROM public.ledger_documents WHERE user_id = v_uid;
  IF FOUND THEN
    RETURN jsonb_build_object('version', v_saved_version, 'ledger', v_saved_data);
  END IF;

  -- First connection only: construct a snapshot from the already-imported tables.
  FOR v_customer IN
    SELECT id, name FROM public.customers
    WHERE user_id = v_uid ORDER BY name
  LOOP
    SELECT COALESCE(jsonb_agg(phone ORDER BY position, id), '[]'::jsonb)
    INTO v_phones FROM public.customer_phones
    WHERE user_id = v_uid AND customer_id = v_customer.id;

    SELECT COALESCE(jsonb_agg(
      jsonb_build_object('date', transaction_date::text, 'type', type, 'amount', amount)
      ORDER BY position, transaction_date, id
    ), '[]'::jsonb)
    INTO v_transactions FROM public.transactions
    WHERE user_id = v_uid AND customer_id = v_customer.id;

    v_ledger := v_ledger || jsonb_build_object(
      v_customer.name,
      jsonb_build_object('phones', v_phones, 'transactions', v_transactions)
    );
  END LOOP;

  SELECT COALESCE(jsonb_agg(customer_data ORDER BY deleted_at, id), '[]'::jsonb)
  INTO v_bin_customers
  FROM public.deleted_customers WHERE user_id = v_uid;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'customer', customer_name,
      'date', transaction_date::text,
      'type', type,
      'amount', amount,
      'deletedAt', deleted_at
    ) ORDER BY deleted_at, id
  ), '[]'::jsonb)
  INTO v_bin_transactions
  FROM public.deleted_transactions WHERE user_id = v_uid;

  v_ledger := v_ledger || jsonb_build_object(
    '__BIN__', jsonb_build_object('customers', v_bin_customers, 'transactions', v_bin_transactions)
  );

  -- Seed the separate live document without modifying imported tables.
  INSERT INTO public.ledger_documents(user_id, data, version)
  VALUES (v_uid, v_ledger, 1)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT data, version INTO v_saved_data, v_saved_version
  FROM public.ledger_documents WHERE user_id = v_uid;

  IF v_saved_data IS NULL THEN RAISE EXCEPTION 'Could not initialize ledger document'; END IF;
  RETURN jsonb_build_object('version', v_saved_version, 'ledger', v_saved_data);
END;
$$;

CREATE OR REPLACE FUNCTION public.save_ledger_snapshot(
  p_ledger jsonb,
  p_expected_version bigint
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_current_version bigint;
  v_new_version bigint;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF p_ledger IS NULL OR jsonb_typeof(p_ledger) <> 'object' THEN
    RAISE EXCEPTION 'Invalid ledger snapshot';
  END IF;
  IF jsonb_typeof(p_ledger->'__BIN__') <> 'object'
     OR jsonb_typeof(p_ledger->'__BIN__'->'customers') <> 'array'
     OR jsonb_typeof(p_ledger->'__BIN__'->'transactions') <> 'array' THEN
    RAISE EXCEPTION 'Incomplete ledger snapshot; save blocked';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));
  SELECT version INTO v_current_version
  FROM public.ledger_documents WHERE user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ledger document not initialized. Reload the page.'; END IF;

  IF p_expected_version IS DISTINCT FROM v_current_version THEN
    RAISE EXCEPTION 'LEDGER_VERSION_CONFLICT: another device has updated the ledger. Reload before saving.';
  END IF;

  UPDATE public.ledger_documents
  SET data = p_ledger,
      version = v_current_version + 1,
      updated_at = now()
  WHERE user_id = v_uid
  RETURNING version INTO v_new_version;

  RETURN v_new_version;
END;
$$;

REVOKE ALL ON FUNCTION public.get_ledger_snapshot() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.save_ledger_snapshot(jsonb, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_ledger_snapshot() TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_ledger_snapshot(jsonb, bigint) TO authenticated;
