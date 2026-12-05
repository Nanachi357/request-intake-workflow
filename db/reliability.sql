BEGIN;
SET LOCAL ROLE journal;
ALTER TABLE requests ADD COLUMN IF NOT EXISTS series integer NOT NULL DEFAULT 1;
ALTER TABLE requests ADD COLUMN IF NOT EXISTS revision bigint NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS delivery_attempts (
  attempt_id uuid PRIMARY KEY,
  request_id text NOT NULL REFERENCES requests,
  series integer NOT NULL,
  attempt_number integer NOT NULL,
  claimed_at timestamptz NOT NULL,
  finished_at timestamptz,
  outcome text,
  reason text,
  retry_delay_seconds integer,
  UNIQUE(request_id,series,attempt_number)
);
CREATE TABLE IF NOT EXISTS operator_events (
  id bigserial PRIMARY KEY,
  request_id text NOT NULL REFERENCES requests,
  decision text NOT NULL,
  reason text NOT NULL,
  old_revision bigint NOT NULL,
  new_revision bigint NOT NULL,
  actor text NOT NULL DEFAULT session_user,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION claim_request() RETURNS SETOF requests LANGUAGE plpgsql AS $$
DECLARE r requests;
BEGIN
  SELECT * INTO r FROM requests WHERE state='queued' AND next_attempt_at<=now()
    ORDER BY next_attempt_at,created_at FOR UPDATE SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE requests SET state='sending',attempts=attempts+1,attempt_id=gen_random_uuid(),
    claimed_at=now(),updated_at=now(),revision=revision+1 WHERE request_id=r.request_id RETURNING * INTO r;
  INSERT INTO delivery_attempts(attempt_id,request_id,series,attempt_number,claimed_at)
    VALUES(r.attempt_id,r.request_id,r.series,r.attempts,r.claimed_at);
  RETURN NEXT r;
END $$;
CREATE OR REPLACE FUNCTION finish_attempt(p_id text,p_attempt uuid,p_outcome text,p_reason text,
  p_number integer DEFAULT NULL,p_url text DEFAULT NULL,p_delay1 integer DEFAULT 5,p_delay2 integer DEFAULT 20)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r requests; target text; delay_s integer;
BEGIN
  SELECT * INTO r FROM requests WHERE request_id=p_id FOR UPDATE;
  IF NOT FOUND OR r.state<>'sending' OR r.attempt_id IS DISTINCT FROM p_attempt THEN
    RETURN jsonb_build_object('applied',false,'error','stale_attempt');
  END IF;
  IF p_outcome NOT IN ('delivered','safe_before_send','uncertain','rejected') THEN RAISE EXCEPTION 'Invalid outcome'; END IF;
  IF p_delay1<1 OR p_delay2<1 THEN RAISE EXCEPTION 'Invalid retry delay'; END IF;
  IF p_outcome='delivered' THEN
    IF p_number IS NULL OR p_url IS NULL THEN RAISE EXCEPTION 'Issue metadata required'; END IF;
    target := 'done';
  ELSIF p_outcome='safe_before_send' AND r.attempts<3 THEN
    target := 'queued'; delay_s := CASE WHEN r.attempts=1 THEN p_delay1 ELSE p_delay2 END;
  ELSE target := 'needs_review'; END IF;
  UPDATE delivery_attempts SET finished_at=now(),outcome=p_outcome,reason=p_reason,retry_delay_seconds=delay_s
    WHERE attempt_id=p_attempt;
  UPDATE requests SET state=target,last_reason=p_reason,updated_at=now(),revision=revision+1,
    next_attempt_at=CASE WHEN delay_s IS NULL THEN next_attempt_at ELSE now()+make_interval(secs=>delay_s) END,
    issue_number=CASE WHEN target='done' THEN p_number ELSE issue_number END,
    issue_url=CASE WHEN target='done' THEN p_url ELSE issue_url END
    WHERE request_id=p_id RETURNING * INTO r;
  RETURN jsonb_build_object('applied',true,'request_id',r.request_id,'state',r.state,'revision',r.revision,'attempts',r.attempts);
END $$;
CREATE OR REPLACE FUNCTION quarantine_stale(p_seconds integer DEFAULT 60) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE r requests; n integer := 0;
BEGIN
  IF p_seconds<1 THEN RAISE EXCEPTION 'Invalid stale threshold'; END IF;
  FOR r IN SELECT * FROM requests WHERE state='sending' AND claimed_at<now()-make_interval(secs=>p_seconds) FOR UPDATE SKIP LOCKED LOOP
    UPDATE delivery_attempts SET finished_at=now(),outcome='uncertain',reason='Sending lease expired; issue may exist'
      WHERE attempt_id=r.attempt_id AND finished_at IS NULL;
    UPDATE requests SET state='needs_review',last_reason='Sending lease expired; issue may exist',revision=revision+1,updated_at=now() WHERE request_id=r.request_id;
    n := n+1;
  END LOOP;
  RETURN n;
END $$;
CREATE OR REPLACE FUNCTION operator_snapshot(p_id text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('request',to_jsonb(r),
    'attempt_history',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.claimed_at),'[]') FROM delivery_attempts a WHERE a.request_id=r.request_id),
    'operator_history',(SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY e.id),'[]') FROM operator_events e WHERE e.request_id=r.request_id)) ORDER BY r.created_at),'[]')
  FROM requests r WHERE (p_id IS NULL AND r.state='needs_review') OR r.request_id=p_id
$$;
CREATE OR REPLACE FUNCTION operator_decide(p_id text,p_revision bigint,p_decision text,p_reason text,p_number integer DEFAULT NULL,p_url text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r requests;
BEGIN
  IF length(trim(p_reason))<1 OR length(p_reason)>2000 THEN RAISE EXCEPTION 'Decision reason required'; END IF;
  IF p_decision NOT IN ('attach','requeue') THEN RAISE EXCEPTION 'Invalid decision'; END IF;
  SELECT * INTO r FROM requests WHERE request_id=p_id FOR UPDATE;
  IF NOT FOUND OR r.state<>'needs_review' OR r.revision IS DISTINCT FROM p_revision THEN
    RETURN jsonb_build_object('applied',false,'error','state_or_revision_conflict');
  END IF;
  IF p_decision='attach' AND (p_number IS NULL OR p_url IS NULL) THEN RAISE EXCEPTION 'Verified issue required'; END IF;
  UPDATE requests SET state=CASE WHEN p_decision='attach' THEN 'done' ELSE 'queued' END,
    issue_number=CASE WHEN p_decision='attach' THEN p_number ELSE NULL END,
    issue_url=CASE WHEN p_decision='attach' THEN p_url ELSE NULL END,
    series=series+CASE WHEN p_decision='requeue' THEN 1 ELSE 0 END,
    attempts=CASE WHEN p_decision='requeue' THEN 0 ELSE attempts END,
    attempt_id=NULL,claimed_at=NULL,next_attempt_at=now(),last_reason=p_reason,revision=revision+1,updated_at=now()
    WHERE request_id=p_id;
  INSERT INTO operator_events(request_id,decision,reason,old_revision,new_revision)
    VALUES(p_id,p_decision,trim(p_reason),p_revision,p_revision+1);
  RETURN jsonb_build_object('applied',true,'request_id',p_id,'revision',p_revision+1);
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT EXECUTE ON FUNCTION operator_snapshot(text),operator_decide(text,bigint,text,text,integer,text) TO intake_operator;
COMMIT;
