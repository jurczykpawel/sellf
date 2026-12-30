"""Disposable v2026.11.0 (oldest supported direct hop) -> candidate database upgrade via the updater's batch builder.

Not the production-backup/Linux bootstrap rehearsal: that remains a separate release proof.
@see contracts.py and admin-panel/scripts/upgrade.sh
"""

import hashlib
import io
import json
import shutil
import subprocess
import tarfile
import urllib.request

from support import CLI, OUT, ROOT, STACK, assert_no_stacks, env, record, require, reserve_stack_ports, resolve_gate_head, stack_status
from prepare import prepare_stack

BASELINE = 'v2026.11.0'
# Every migration the baseline does not ship, in apply order: the updater sends them as one batch
# and the RPC records the last one, exactly as on an installation that skipped releases.
_RELEASED = set(
    subprocess.check_output(
        ['git', 'ls-tree', '-r', '--name-only', BASELINE, '--', 'supabase/migrations'], cwd=ROOT, text=True
    ).splitlines()
)
PENDING = sorted(
    p.stem for p in (ROOT / 'supabase/migrations').glob('*.sql') if str(p.relative_to(ROOT)) not in _RELEASED
)
assert PENDING, 'no migrations added since the baseline'
MIGRATION = PENDING[-1]
VERSIONS = "','".join(name.split('_', 1)[0] for name in PENDING)


def build_batch(output):
    updater = (ROOT / 'admin-panel/scripts/upgrade.sh').read_text()
    start = updater.index('build_migration_batch() {')
    end = updater.index('\n}\n', start) + 3
    # Run the actual candidate function, never a Python reimplementation of its SQL.
    names = ('RESET_RPC_LIMIT=', 'RETURN_TO_MIGRATION=')
    constants = ''.join(line + '\n' for line in updater.splitlines() if line.startswith(names))
    script = (
        'set -euo pipefail\n' + constants + updater[start:end] + '\nlog() { echo "$@" >&2; }\nbuild_migration_batch "$@"\n'
    )
    with (OUT / 'historical-build-batch.log').open('w') as log:
        subprocess.run(
            ['bash', '-s', '--', str(output), *PENDING],
            input=script,
            text=True,
            env={**env, 'INSTALL_DIR': str(ROOT)},
            stdout=log,
            stderr=subprocess.STDOUT,
            check=True,
        )


def sql(source):
    with (OUT / 'historical-psql.log').open('a') as log:
        result = subprocess.run(
            [
                'docker',
                'exec',
                '-i',
                'supabase_db_sellf-rcgate',
                'psql',
                '-X',
                '-U',
                'postgres',
                '-d',
                'postgres',
                '-At',
                '-v',
                'ON_ERROR_STOP=1',
            ],
            input=source,
            text=True,
            env=env,
            stdout=subprocess.PIPE,
            stderr=log,
        )
        log.write(result.stdout)
    result.check_returncode()
    return result.stdout.strip()


def compare_counts(before, after):
    """Changed row counts; a table missing from `after` was dropped, which is data loss unless it was empty."""
    lost = [name for name in before if name not in after and before[name] != '0']
    assert not lost, f'Migration dropped tables with rows: {lost}'
    return {
        name: {'before': count, **({'after': after[name]} if name in after else {})}
        for name, count in before.items()
        if after.get(name) != count
    }


def main():
    assert_no_stacks()
    assert not STACK.exists(), 'Historical upgrade needs a fresh owned stack directory'
    prepare_stack(STACK)
    # Keep the isolated candidate config, but use ONLY the released migrations/templates/seed.
    archive = subprocess.check_output(['git', 'archive', BASELINE, 'supabase'], cwd=ROOT)
    with tarfile.open(fileobj=io.BytesIO(archive)) as contents:
        for directory in ['migrations', 'templates']:
            shutil.rmtree(STACK / 'supabase' / directory, ignore_errors=True)
        for member in contents.getmembers():
            if member.name == 'supabase/config.toml':
                continue
            contents.extract(member, STACK, filter='data')
    started = False
    try:
        started = True
        reserve_stack_ports()
        require('historical-start', [CLI, 'start', '--workdir', str(STACK)])
        require(
            'historical-ready',
            ['python3', '-B', str(ROOT / 'supabase/tests/local_stack.py'), 'ready', str(STACK)],
            extra={'SUPABASE_URL': 'http://127.0.0.1:55321', 'SUPABASE_DB_CONTAINER': 'supabase_db_sellf-rcgate'},
        )
        status = stack_status()
        assert sql(f"SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version IN ('{VERSIONS}')") == '0'
        assert sql("SELECT rolsuper FROM pg_roles WHERE rolname=current_user") == 'f'
        def counts():
            tables = sql("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename").splitlines()
            return {name: sql('SELECT count(*) FROM public."' + name.replace('"', '""') + '"') for name in tables}

        before = counts()
        batch = OUT / 'historical-batch.sql'
        build_batch(batch)
        source = batch.read_text()

        def apply(source):
            payload = {
                'migration_version': MIGRATION,
                'migration_sql': source,
                'content_checksum': hashlib.sha256(source.encode()).hexdigest(),
            }
            request = urllib.request.Request(
                status['API_URL'] + '/rest/v1/rpc/apply_migration',
                json.dumps(payload).encode(),
                headers={
                    'apikey': status['SERVICE_ROLE_KEY'],
                    'Authorization': 'Bearer ' + status['SERVICE_ROLE_KEY'],
                    'Content-Type': 'application/json',
                },
            )
            with urllib.request.urlopen(request, timeout=300) as response:
                return json.load(response)

        result = apply(source)
        assert result.get('success') is True and result.get('skipped') is False, result
        repeated = apply(source)
        assert repeated.get('success') is True and repeated.get('skipped') is True, repeated
        assert sql(f"SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version IN ('{VERSIONS}')") == str(len(PENDING))
        after = counts()
        differences = compare_counts(before, after)
        # 11.1 may intentionally add dictionary/configuration rows; financial/access rows must survive.
        retained = [
            'products',
            'profiles',
            'payment_transactions',
            'payment_line_items',
            'user_product_access',
            'guest_purchases',
            'subscriptions',
            'coupons',
        ]
        assert all(before[name] == after.get(name) for name in retained), differences
        record(
            'historical-11-0-to-11-1',
            0,
            baseline=BASELINE,
            head=resolve_gate_head(expected=env.get('RC_GATE_SHA')),
            migration=MIGRATION,
            sqlBytes=batch.stat().st_size,
            repeatSkipped=True,
            countsBefore=[{'table': name, 'count': count} for name, count in before.items()],
            countsAfter=[{'table': name, 'count': count} for name, count in after.items()],
            changedCounts=[{'table': name, **counts} for name, counts in differences.items()],
        )
    finally:
        if started:
            require(
                'historical-owned-stop',
                [CLI, 'stop', '--project-id', 'sellf-rcgate', '--no-backup', '--workdir', str(STACK)],
            )


if __name__ == '__main__':
    main()
