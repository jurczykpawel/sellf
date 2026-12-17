"""Runner-local paths, credentials, and stage receipts."""

import base64
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import subprocess
import sys
import tempfile
import time

from validate_receipt import CREDENTIAL

TOOLS = Path(__file__).resolve().parent
ROOT = Path(os.environ.get('RC_GATE_ROOT', TOOLS.parents[1])).resolve()
ADMIN = ROOT / 'admin-panel'
RUNNER_TEMP = Path(os.environ.get('RUNNER_TEMP', tempfile.gettempdir()))
OUT = Path(os.environ.get('RC_GATE_OUT', RUNNER_TEMP / 'release-gate'))
STACK = OUT / 'stack'
RUNTIME = OUT / 'tools'
RECEIPT = OUT / 'public' / 'results.jsonl'
masked_values = set()


def native_supabase_cli():
    """Path of the native Supabase CLI, never the npm `dist/supabase.js` shim.

    The shim execs SUPABASE_CLI_BINARY_OVERRIDE; pointing that at the shim itself made it exec itself forever
    (GHA runs 45451064020/45454122537: thousands of node processes exhausted 16 GB during `supabase start`).
    """
    found = shutil.which('supabase')
    if not found:
        return 'supabase'
    real = Path(os.path.realpath(found))
    with real.open('rb') as handle:
        if handle.read(4) != b'#!/u' and not real.name.endswith('.js'):
            return str(real)
    for parent in real.parents:
        platform = 'darwin' if sys.platform == 'darwin' else 'linux'
        candidates = sorted(parent.glob(f'node_modules/@supabase/cli-{platform}-*/bin/supabase')) + sorted(
            parent.glob(f'@supabase/cli-{platform}-*/bin/supabase')
        )
        candidates = [c for c in candidates if 'musl' not in c.parts[-3]]
        if candidates:
            return str(candidates[0])
        if parent.name == 'node_modules' and parent.parent.name.startswith('setup-cli'):
            break
        if parent == Path(real.anchor):
            break
    raise AssertionError('Native Supabase CLI binary not found next to the npm shim')


CLI = native_supabase_cli()
env = {
    **os.environ,
    'SUPABASE_CLI_BINARY_OVERRIDE': CLI,
    'SUPABASE_TELEMETRY_DISABLED': '1',
    'NEXT_TELEMETRY_DISABLED': '1',
    'DOTENV_CONFIG_QUIET': 'true',
    'SELLF_TELEMETRY_DISABLED': 'true',
    'NODE_OPTIONS': '--max-old-space-size=4096',
    'PYTHONDONTWRITEBYTECODE': '1',
    # Browser specs that need an exclusive machine assert a slot ticket; each GHA job owns its runner.
    'SLOT_TICKET': 'gha-' + os.environ.get('GITHUB_RUN_ID', 'local'),
}
# Read-only workflow token, only for the upgrade matrix's GitHub release lookup (anonymous runner IPs hit the API limit).
RELEASE_LOOKUP_TOKEN = os.environ.get('RC_GATE_GITHUB_TOKEN', '')
for name in (
    'RC_GATE_GITHUB_TOKEN',
    'STRIPE_SANDBOX_SECRET_KEY',
    'STRIPE_SANDBOX_PUBLISHABLE_KEY',
    'STRIPE_SANDBOX_ACCOUNT_ID',
    'RELEASE_GATE_TUNNELS',  # added back by all.tunnel_environment() for the lanes that use it
    'GITHUB_ENV',
    'GITHUB_OUTPUT',
    'GITHUB_PATH',
    'GITHUB_STEP_SUMMARY',
    'GITHUB_STATE',
):
    env.pop(name, None)


def mask(value):
    masked_values.add(value)
    if os.environ.get('GITHUB_ACTIONS') == 'true':
        assert value and not re.search(r'[\r\n]', value), 'Expected a single-line credential'
        print('::add-mask::' + value.replace('%', '%25'), flush=True)


def redact(text):
    for value in sorted(masked_values, key=len, reverse=True):
        if value:
            text = text.replace(value, '[redacted]')
    return CREDENTIAL.sub('[redacted]', text)


def record(name, code, **data):
    entry = {'name': name, 'exit': code, **data}
    line = json.dumps(entry, separators=(',', ':'))
    RECEIPT.parent.mkdir(parents=True, exist_ok=True)
    with RECEIPT.open('a') as file:
        file.write(line + '\n')
    print('RESULT ' + line, flush=True)
    return code


def run(name, cmd, cwd=ROOT, extra=None, stdin=None, stdout=None, timeout=None, retried=False):
    print(f'START {name}', flush=True)
    start = time.monotonic()
    code = 1
    try:
        with (OUT / (name + '.log')).open('w') as log:
            with subprocess.Popen(
                cmd,
                cwd=cwd,
                env={**env, **(extra or {})},
                stdout=stdout or log,
                stderr=log if stdout else subprocess.STDOUT,
                stdin=subprocess.PIPE if stdin is not None else subprocess.DEVNULL,
                text=True,
                start_new_session=True,
            ) as child:
                try:
                    child.communicate(stdin, timeout=timeout)
                    code = child.returncode
                except subprocess.TimeoutExpired:
                    code = 124
                finally:
                    try:
                        os.killpg(child.pid, signal.SIGTERM)
                    except ProcessLookupError:
                        pass
                    try:
                        child.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        try:
                            os.killpg(child.pid, signal.SIGKILL)
                        except ProcessLookupError:
                            pass
    except OSError:
        pass
    seconds = round(time.monotonic() - start, 1)
    if retried and code:
        # The caller retries this step; its own failure is published but does not fail the lane.
        record(name, 0, seconds=seconds, error=f'exit {code}, retried')
        return code
    return record(name, code, seconds=seconds)


def require(name, *args, **kwargs):
    if run(name, *args, **kwargs):
        raise RuntimeError(name)


def resolve_gate_head(root=ROOT, expected=None):
    actual = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip()
    assert expected is None or expected == actual, 'HEAD differs from candidate SHA'
    return actual


def validate_release_version(version):
    assert re.fullmatch(r'20[0-9]{2}\.(?:[1-9]|1[0-2])\.(?:0|[1-9][0-9]*)(?:-rc\.[1-9][0-9]*)?', version), (
        'Expected CalVer YYYY.M.patch or YYYY.M.patch-rc.N'
    )
    return version


def latest_stable_tag(root=ROOT):
    """Latest stable CalVer tag reachable from HEAD (RC tags never become the baseline)."""
    return subprocess.check_output(
        ['git', 'describe', '--tags', '--abbrev=0', '--match', 'v[0-9][0-9][0-9][0-9].*', '--exclude', '*-rc*'],
        cwd=root,
        text=True,
    ).strip()


def generate_credentials():
    values = {
        key: secrets.token_hex(32)
        for key in (
            'CHECKOUT_BINDING_SECRET',
            'LOGINWALL_SECRET',
            'ALTCHA_HMAC_KEY',
            'CRON_SECRET',
            'RC_GATE_SUPABASE_JWT_SECRET',
            'RC_GATE_UPGRADE_JWT_SECRET',
        )
    }
    values['RC_GATE_SUPABASE_PUBLISHABLE_KEY'] = 'sb_publishable_' + secrets.token_urlsafe(32)
    values['RC_GATE_SUPABASE_SECRET_KEY'] = 'sb_secret_' + secrets.token_urlsafe(32)
    values['RC_GATE_MATRIX_API_KEY'] = 'sf_live_' + secrets.token_hex(32)
    values['RC_GATE_MATRIX_ADMIN_PASSWORD'] = secrets.token_hex(24)
    values['APP_ENCRYPTION_KEY'] = base64.b64encode(secrets.token_bytes(32)).decode()
    for value in values.values():
        mask(value)
    env.update(values)


def stack_status():
    status = json.loads(
        subprocess.check_output(
            [CLI, 'status', '--workdir', str(STACK), '-o', 'json'], cwd=ROOT, env=env, stderr=subprocess.DEVNULL
        )
    )
    assert status['API_URL'] == 'http://127.0.0.1:55321'
    assert status['JWT_SECRET'] == env['RC_GATE_SUPABASE_JWT_SECRET'], 'Unexpected stack JWT configuration'
    assert status['SECRET_KEY'] == env['RC_GATE_SUPABASE_SECRET_KEY'], 'Unexpected stack API key configuration'
    for key in ('ANON_KEY', 'SERVICE_ROLE_KEY', 'PUBLISHABLE_KEY', 'SECRET_KEY', 'JWT_SECRET'):
        if status.get(key):
            mask(status[key])
    return status


def configure():
    status = stack_status()
    updates = dict.fromkeys(
        ('SUPABASE_URL', 'PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'OFFER_TEST_SUPABASE_URL'),
        status['API_URL'],
    )
    updates.update(
        dict.fromkeys(('SUPABASE_ANON_KEY', 'ANON_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY'), status['ANON_KEY'])
    )
    updates.update(dict.fromkeys(('SUPABASE_SERVICE_ROLE_KEY', 'OFFER_TEST_SERVICE_KEY'), status['SERVICE_ROLE_KEY']))
    updates.update(
        dict.fromkeys(
            ('SITE_URL', 'NEXT_PUBLIC_SITE_URL', 'NEXT_PUBLIC_BASE_URL', 'NEXT_PUBLIC_APP_URL'), 'http://localhost:3777'
        )
    )
    updates.update(
        SUPABASE_DB_CONTAINER='supabase_db_sellf-rcgate',
        MAILPIT_URL='http://127.0.0.1:55324',
        SUPABASE_TEST_WORKDIR=str(STACK),
        TRUSTED_PROXY='true',
        DEMO_MODE='false',
        # Values the Mac gate inherited from the candidate's .env.example.
        NEXT_PUBLIC_DEMO_MODE='false',
        NEXT_PUBLIC_CURRENCY_PROVIDER='manual',
        DISPOSABLE_EMAIL_FILTER_ENABLED='true',
        DISPOSABLE_EMAIL_CACHE_TTL='3600000',
        MAIN_DOMAIN='',
        STRIPE_COLLECT_TERMS_OF_SERVICE='false',
        SUPABASE_KEEP_ALIVE='false',
    )
    env.update(updates)
    # The Stripe runner and some test helpers load dotenv themselves.
    write_env(
        ADMIN / '.env.local',
        updates
        | {
            key: env[key]
            for key in (
                'APP_ENCRYPTION_KEY',
                'ALTCHA_HMAC_KEY',
                'CRON_SECRET',
                'CHECKOUT_BINDING_SECRET',
                'LOGINWALL_SECRET',
            )
        },
    )
    write_env(OUT / 'affiliates.env', updates)


def write_env(path, values):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as file:
        file.writelines(f'{key}={value}\n' for key, value in values.items())


# Fixed gate ports outside the Supabase config: the matrix fixture (55330) and its app container (55331).
EXTRA_GATE_PORTS = (55330, 55331)
RESERVED_PORTS_FILE = Path('/proc/sys/net/ipv4/ip_local_reserved_ports')


def reserve_ports(ports, sysctl=None):
    """Linux hands 32768-60999 to outgoing connections, so a runner connection can take a gate stack port
    before `supabase start` binds it (GHA 49795860833: `address already in use` on 55324). Reserve the range
    in the kernel, keeping what is already reserved. Call before every stack start; repeating it is harmless."""
    low, high = min(ports), max(ports)
    if not RESERVED_PORTS_FILE.exists():
        return record('reserve-ports', 0, ports=f'{low}-{high}', error='not Linux, nothing to reserve')
    current = RESERVED_PORTS_FILE.read_text().strip()
    value = ','.join(part for part in (current, f'{low}-{high}') if part)
    command = sysctl or ['sudo', '-n', 'sysctl', '-w', 'net.ipv4.ip_local_reserved_ports=' + value]
    code = subprocess.run(command, capture_output=True, text=True).returncode
    return record('reserve-ports', code, ports=f'{low}-{high}')


def reserve_stack_ports():
    from prepare import stack_ports

    config = (ROOT / 'supabase' / 'config.toml').read_text()
    if reserve_ports([*stack_ports(config), *EXTRA_GATE_PORTS]):
        raise RuntimeError('reserve-ports')


def assert_no_stacks():
    names = subprocess.check_output(['docker', 'ps', '--format', '{{.Names}}'], text=True, env=env).splitlines()
    assert not any(name.startswith('supabase_db_') for name in names), 'Unexpected local Supabase stack'


def clean():
    for port in (3777, 3778, 3779, 3789, 55331):
        listing = subprocess.run(['lsof', '-tiTCP:' + str(port), '-sTCP:LISTEN'], capture_output=True, text=True)
        assert listing.returncode in (0, 1), f'Cannot inspect port {port}'
        assert not listing.stdout.strip(), f'Port {port} is occupied'
