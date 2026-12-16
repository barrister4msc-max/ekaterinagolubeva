"""Render the reviewed E06 migration history transaction for psql."""
import argparse
import base64
import hashlib
import json
import tarfile
import zipfile

ORIGINAL = "652d41cb2681ead4218e6f296da708c0b3de809dc93f9d8198bb5033a9a10a67"
CANDIDATE = "ee4f384e5d35ba87a8ad0fe9e98912df34bdcd180c64d66a6d61850350fe0ed5"


def checked_payload(rows, expected):
    data = [[r["version"], r["name"], r["statements"]] for r in sorted(rows, key=lambda r: r["version"])]
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
    if len(data) != 78 or hashlib.sha256(raw).hexdigest() != expected:
        raise ValueError("Input does not match the reviewed 78-row snapshot")
    return base64.b64encode(raw).decode()


def stage(table, payload):
    return f"""CREATE TEMP TABLE {table} (version text PRIMARY KEY, name text, statements text[]) ON COMMIT DROP;
INSERT INTO {table}
SELECT x->>0, x->>1, ARRAY(SELECT jsonb_array_elements_text(x->2))
FROM jsonb_array_elements(convert_from(decode('{payload}','base64'),'UTF8')::jsonb) x;"""


def verify(table):
    return f"""IF EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations h FULL JOIN {table} s USING(version)
        WHERE h.version IS NULL OR s.version IS NULL
           OR (h.name,h.statements) IS DISTINCT FROM (s.name,s.statements)) THEN
        RAISE EXCEPTION 'History differs from {table}';
    END IF;"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("backup", help="Private November 23 tar.gz")
    parser.add_argument("candidate", help="Reviewed replay artifact ZIP")
    parser.add_argument("--reverse", action="store_true")
    parser.add_argument("--commit", action="store_true", help="Emit COMMIT instead of a rehearsal ROLLBACK")
    args = parser.parse_args()
    with tarfile.open(args.backup) as archive:
        rows = [r for offset in range(0, 78, 8)
                for r in json.load(archive.extractfile(f"history_{offset:02d}.json"))["rows"]]
    before = checked_payload(rows, ORIGINAL)
    with zipfile.ZipFile(args.candidate) as archive:
        after = checked_payload(json.load(archive.open("kati_candidate_history.json"))["rows"], CANDIDATE)
    if args.reverse:
        before, after = after, before
    print("BEGIN;")
    print("SET LOCAL lock_timeout = '3s';")
    print("SET LOCAL statement_timeout = '30s';")
    print(stage("e06_before", before))
    print(stage("e06_after", after))
    print("LOCK TABLE supabase_migrations.schema_migrations IN SHARE ROW EXCLUSIVE MODE;")
    print(f"""DO $e06$
DECLARE changed integer;
BEGIN
    {verify("e06_before")}
    UPDATE supabase_migrations.schema_migrations h SET name=s.name, statements=s.statements
    FROM e06_after s WHERE s.version=h.version
      AND (h.name,h.statements) IS DISTINCT FROM (s.name,s.statements);
    GET DIAGNOSTICS changed = ROW_COUNT;
    IF changed <> 43 THEN RAISE EXCEPTION 'Expected 43 changes, found %',changed; END IF;
    {verify("e06_after")}
END;
$e06$;""")
    print("COMMIT;" if args.commit else "ROLLBACK;")


if __name__ == "__main__":
    main()
