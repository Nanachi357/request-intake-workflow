SET ROLE journal;
CREATE TABLE requests (
  request_id text PRIMARY KEY,
  subject text NOT NULL,
  details text NOT NULL,
  priority text NOT NULL CHECK (priority IN ('normal','high')),
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','sending','needs_review','done')),
  attempts integer NOT NULL DEFAULT 0,
  attempt_id uuid,
  claimed_at timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_reason text,
  issue_number integer,
  issue_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION accept_request(p_id text,p_subject text,p_details text,p_priority text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r requests; inserted boolean;
BEGIN
  INSERT INTO requests(request_id,subject,details,priority)
  VALUES(p_id,p_subject,p_details,p_priority) ON CONFLICT DO NOTHING
  RETURNING * INTO r;
  inserted := FOUND;
  IF NOT inserted THEN SELECT * INTO r FROM requests WHERE request_id=p_id; END IF;
  IF (r.subject,r.details,r.priority) IS DISTINCT FROM (p_subject,p_details,p_priority) THEN
    RETURN jsonb_build_object('code',409,'body',jsonb_build_object('error','request_id_conflict'));
  END IF;
  RETURN jsonb_build_object('code',CASE WHEN inserted THEN 202 ELSE 200 END,
    'body',jsonb_build_object('request_id',r.request_id,'state',r.state,'issue_url',r.issue_url));
END $$;
