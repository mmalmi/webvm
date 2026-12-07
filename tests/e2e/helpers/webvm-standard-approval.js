import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { nativeDockerImage } from '../../../scripts/native-fixture.mjs';
import { DEFAULT_FIPS_WEBSOCKET_SEED_URLS } from '../../../src/lib/webvmFipsConfig.js';

import { recipientFromJoinRequest } from './webvm-exit-admin.js';

const APPROVAL_SCRIPT = [
	'set -eu',
	'DATA_DIR="$1"',
	'NVPN_BIN="$2"',
	'RECIPIENT="$3"',
	'TIMEOUT_SECS="$4"',
	'IFACE="$5"',
	'shift 5',
	'',
	'if [ "${NVPN_ENSURE_LINUX_NET_TOOLS:-0}" = "1" ]; then',
	'  if ! command -v iptables >/dev/null 2>&1 || ! ip -o addr show dev lo >/dev/null 2>&1; then',
	'    if command -v apk >/dev/null 2>&1; then',
	'      apk add --no-cache -q iproute2 iptables ca-certificates >&2',
	'    fi',
	'  fi',
	'fi',
	'',
	'CONFIG="$DATA_DIR/config.toml"',
	'REQ_FILE="$DATA_DIR/join-request.txt"',
	'OUTBOX="$CONFIG.join-roster-outbox"',
	'DAEMON_LOG="$DATA_DIR/daemon-stdout.log"',
	'',
	'if [ ! -f "$CONFIG" ]; then',
	'  "$NVPN_BIN" init --config "$CONFIG" --force >/dev/null',
	'  "$NVPN_BIN" set --config "$CONFIG" --network-id webvm-standard-e2e --join-requests-enabled true --json >/dev/null',
	'fi',
	'',
	'has_outbox_entries() {',
	'  for entry in "$OUTBOX"/*.json; do',
	'    if [ -f "$entry" ]; then',
	'      return 0',
	'    fi',
	'  done',
	'  return 1',
	'}',
	'',
	'if ! has_outbox_entries; then',
	'  "$NVPN_BIN" join-requests approve --config "$CONFIG" --request-file "$REQ_FILE" --json >/dev/null',
	'fi',
	'',
	'printf \'{"ok":true,"event":"approved","recipient":"%s"}\\n\' "$RECIPIENT"',
	'',
	'DAEMON_PID=""',
	'stop_daemon() {',
	'  if [ -n "$DAEMON_PID" ] && kill -0 "$DAEMON_PID" 2>/dev/null; then',
	'    kill -TERM "$DAEMON_PID" 2>/dev/null || true',
	'    wait "$DAEMON_PID" 2>/dev/null || true',
	'  fi',
	'}',
	'trap \'stop_daemon; exit 143\' TERM INT',
	'',
	'"$NVPN_BIN" daemon --config "$CONFIG" --iface "$IFACE" "$@" >"$DAEMON_LOG" 2>&1 &',
	'DAEMON_PID=$!',
	'',
	'ELAPSED=0',
	'while [ "$ELAPSED" -lt "$TIMEOUT_SECS" ]; do',
	'  if ! has_outbox_entries; then',
	'    stop_daemon',
	'    printf \'{"ok":true,"event":"delivered","recipient":"%s"}\\n\' "$RECIPIENT"',
	'    exit 0',
	'  fi',
	'  if ! kill -0 "$DAEMON_PID" 2>/dev/null; then',
	'    tail -n 60 "$DAEMON_LOG" >&2 || true',
	'    printf \'{"ok":false,"event":"error","recipient":"%s","error":"nvpn daemon exited before delivering join roster"}\\n\' "$RECIPIENT"',
	'    exit 1',
	'  fi',
	'  sleep 1',
	'  ELAPSED=$((ELAPSED + 1))',
	'done',
	'',
	'stop_daemon',
	'tail -n 60 "$DAEMON_LOG" >&2 || true',
	'printf \'{"ok":false,"event":"error","recipient":"%s","error":"timed out waiting for join roster delivery receipt"}\\n\' "$RECIPIENT"',
	'exit 1',
].join('\n');

export function buildStandardApprovalCommand({
	fixture,
	dataDir,
	recipient,
	timeoutSeconds,
	env = process.env,
}) {
	const hostDataDir = realpathSync(dataDir);
	const seedArgs = DEFAULT_FIPS_WEBSOCKET_SEED_URLS.flatMap((url) => [
		'--fips-websocket-seed-url', url,
	]);
	const rustLog = env.NVPN_STANDARD_JOIN_RUST_LOG || 'info';
	const dockerImage = nativeDockerImage(env);
	if (dockerImage) {
		const containerName = `iris-webvm-nvpn-approval-${process.pid}-${randomBytes(4).toString('hex')}`;
		const iface = env.NVPN_STANDARD_APPROVAL_IFACE?.trim() || 'nvpn0';
		return {
			command: env.DOCKER?.trim() || 'docker',
			args: [
				'run', '--rm',
				'--name', containerName,
				'--cap-add=NET_ADMIN',
				'--device=/dev/net/tun',
				'-e', `RUST_LOG=${rustLog}`,
				'-e', 'NVPN_ENSURE_LINUX_NET_TOOLS=1',
				'-v', `${fixture.binary}:/usr/local/bin/nvpn:ro`,
				'-v', `${hostDataDir}:/data`,
				dockerImage,
				'sh', '-eu', '-c', APPROVAL_SCRIPT,
				'webvm-standard-approval',
				'/data',
				'/usr/local/bin/nvpn',
				recipient,
				String(timeoutSeconds),
				iface,
				...seedArgs,
			],
			containerName,
		};
	}
	const iface = env.NVPN_STANDARD_APPROVAL_IFACE?.trim()
		|| (process.platform === 'linux' ? 'nvpn0' : 'utun');
	return {
		command: env.SH?.trim() || '/bin/sh',
		args: [
			'-eu', '-c', APPROVAL_SCRIPT,
			'webvm-standard-approval',
			hostDataDir,
			fixture.binary,
			recipient,
			String(timeoutSeconds),
			iface,
			...seedArgs,
		],
		containerName: '',
	};
}

export function runStandardApproval({
	fixture,
	request,
	dataDir,
	isGuestRosterApplied,
	env = process.env,
}) {
	return new Promise((resolve, reject) => {
		const timeoutSeconds = Number.parseInt(
			env.NVPN_STANDARD_APPROVAL_TIMEOUT_SECS || '90',
			10,
		);
		if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1) {
			reject(new Error('NVPN_STANDARD_APPROVAL_TIMEOUT_SECS must be a positive integer'));
			return;
		}
		const recipient = recipientFromJoinRequest(request);
		writeFileSync(path.join(dataDir, 'join-request.txt'), `${request}\n`, { mode: 0o600 });
		const spec = buildStandardApprovalCommand({
			fixture,
			dataDir,
			recipient,
			timeoutSeconds,
			env,
		});
		const dockerBin = env.DOCKER?.trim() || 'docker';
		const child = spawn(spec.command, spec.args, {
			cwd: fixture.repository,
			env: {
				...env,
				RUST_LOG: env.NVPN_STANDARD_JOIN_RUST_LOG || 'info',
			},
			stdio: ['ignore', 'pipe', 'pipe'],
		});
		let stdout = '';
		let stderr = '';
		const events = [];
		let settled = false;
		let checkingGuest = false;
		const stopChild = () => {
			child.kill('SIGTERM');
			if (spec.containerName) {
				execFile(dockerBin, ['rm', '-f', spec.containerName], { timeout: 10_000 }, () => {});
			}
		};
		const finish = (callback, value) => {
			if (settled) return;
			settled = true;
			clearTimeout(timeout);
			clearInterval(guestPoll);
			callback(value);
		};
		const timeout = setTimeout(() => {
			stopChild();
			finish(reject, new Error(`standard approval helper timed out: ${stderr}`));
		}, (timeoutSeconds + 30) * 1_000);
		const guestPoll = setInterval(async () => {
			if (settled || checkingGuest || !isGuestRosterApplied) return;
			checkingGuest = true;
			try {
				if (await isGuestRosterApplied()) {
					stopChild();
					finish(resolve, [
						...events,
						{ ok: true, event: 'approved', recipient },
						{ ok: true, event: 'delivered', recipient },
					]);
				}
			} finally {
				checkingGuest = false;
			}
		}, 2_000);
		child.stdout.on('data', (chunk) => {
			stdout += chunk.toString();
			for (;;) {
				const newline = stdout.indexOf('\n');
				if (newline < 0) break;
				const line = stdout.slice(0, newline).trim();
				stdout = stdout.slice(newline + 1);
				if (line) events.push(JSON.parse(line));
			}
		});
		child.stderr.on('data', (chunk) => {
			stderr = `${stderr}${chunk}`.slice(-12_000);
		});
		child.on('error', (error) => finish(reject, error));
		child.on('close', (code, signal) => {
			if (settled) return;
			const stagedWithoutReceipt = code === 1 && !signal
				&& events.some((event) => event.ok === true && event.event === 'approved')
				&& events.some((event) => event.ok === false && event.event === 'error');
			if (stagedWithoutReceipt) {
				finish(resolve, events);
				return;
			}
			if (code !== 0 || signal) {
				finish(reject, new Error(
					`standard approval helper exited ${signal || code}: ${stderr}`
					+ `\n${events.map((event) => JSON.stringify(event)).join('\n')}`,
				));
				return;
			}
			finish(resolve, events);
		});
	});
}
