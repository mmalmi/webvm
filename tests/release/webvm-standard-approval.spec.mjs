import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { nip19 } from 'nostr-tools';

import {
	buildStandardApprovalCommand,
	runStandardApproval,
} from '../e2e/helpers/webvm-standard-approval.js';

const RECIPIENT_HEX = '11'.repeat(32);
const SAMPLE_REQUEST = `nvpn://join-request/${Buffer.from(JSON.stringify({
	deviceAppKeyNpub: nip19.npubEncode(RECIPIENT_HEX),
	requestNpub: nip19.npubEncode('22'.repeat(32)),
	requestSecret: 'test-secret',
	label: 'webvm',
})).toString('base64url')}`;

test('standard approval runs canonical nvpn CLI and daemon until the outbox drains', async (t) => {
	const dir = mkdtempSync(path.join(tmpdir(), 'webvm-std-approval-'));
	const logFile = path.join(dir, 'calls.log');
	const nvpn = path.join(dir, 'nvpn');
	t.after(() => rmSync(dir, { recursive: true, force: true }));

	writeFileSync(nvpn, [
		'#!/bin/sh',
		'set -eu',
		`printf '%s\\n' "$*" >> '${logFile}'`,
		'cmd="$1"; shift',
		'case "$cmd" in',
		'  init)',
		'    cfg=""',
		'    while [ "$#" -gt 0 ]; do',
		'      if [ "$1" = "--config" ]; then cfg="$2"; shift 2; else shift; fi',
		'    done',
		'    printf "enabled = false\\n" > "$cfg"',
		'    ;;',
		'  set)',
		'    ;;',
		'  join-requests)',
		'    cfg=""',
		'    while [ "$#" -gt 0 ]; do',
		'      if [ "$1" = "--config" ]; then cfg="$2"; shift 2; else shift; fi',
		'    done',
		'    mkdir -p "$cfg.join-roster-outbox"',
		'    printf "{}\\n" > "$cfg.join-roster-outbox/roster.json"',
		'    printf \'{"approved":true}\\n\'',
		'    ;;',
		'  daemon)',
		'    cfg=""',
		'    while [ "$#" -gt 0 ]; do',
		'      if [ "$1" = "--config" ]; then cfg="$2"; shift 2; else shift; fi',
		'    done',
		'    rm -f "$cfg.join-roster-outbox/roster.json"',
		'    sleep 5',
		'    ;;',
		'esac',
		'',
	].join('\n'));
	chmodSync(nvpn, 0o755);
	const fsDir = mkdtempSync(path.join(dir, 'run-'));
	const fixture = { binary: nvpn, repository: dir };

	const events = await runStandardApproval({
		fixture,
		request: SAMPLE_REQUEST,
		dataDir: fsDir,
		env: {
			PATH: process.env.PATH || '/usr/bin:/bin',
			NVPN_STANDARD_APPROVAL_TIMEOUT_SECS: '15',
		},
	});
	assert.deepEqual(events, [
		{ ok: true, event: 'approved', recipient: RECIPIENT_HEX },
		{ ok: true, event: 'delivered', recipient: RECIPIENT_HEX },
	]);
	const calls = readFileSync(logFile, 'utf8').trim().split('\n');
	assert.match(calls[0], /^init --config .*config\.toml --force$/u);
	assert.match(calls[1], /^set --config .* --network-id webvm-standard-e2e --join-requests-enabled true --json$/u);
	assert.match(calls[2], /^join-requests approve --config .* --request-file .*join-request\.txt --json$/u);
	assert.match(calls[3], /^daemon --config .* --fips-websocket-seed-url wss:\/\/fips1\.iris\.to\/fips --fips-websocket-seed-url wss:\/\/fips2\.iris\.to\/fips$/u);

	// Re-running against an existing config.toml preserves it without re-running init.
	writeFileSync(logFile, '');
	const retryEvents = await runStandardApproval({
		fixture,
		request: SAMPLE_REQUEST,
		dataDir: fsDir,
		env: {
			PATH: process.env.PATH || '/usr/bin:/bin',
			NVPN_STANDARD_APPROVAL_TIMEOUT_SECS: '15',
		},
	});
	assert.deepEqual(retryEvents, events);
	const retryCalls = readFileSync(logFile, 'utf8').trim().split('\n');
	assert.ok(!retryCalls.some((line) => line.startsWith('init ')));
});

test('standard approval Docker mode mounts the attested binary and requests TUN capabilities', (t) => {
	const dir = mkdtempSync(path.join(tmpdir(), 'webvm-std-docker-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const binary = path.join(dir, 'nvpn');
	writeFileSync(binary, '');
	const spec = buildStandardApprovalCommand({
		fixture: { binary, repository: dir },
		dataDir: dir,
		recipient: RECIPIENT_HEX,
		timeoutSeconds: 60,
		env: {
			DOCKER: '/usr/local/bin/docker',
			NVPN_WEBVM_DOCKER_IMAGE: 'alpine:3.21',
		},
	});
	assert.equal(spec.command, '/usr/local/bin/docker');
	assert.match(spec.containerName, /^iris-webvm-nvpn-approval-/u);
	assert.ok(spec.args.includes('--cap-add=NET_ADMIN'));
	assert.ok(spec.args.includes('--device=/dev/net/tun'));
	assert.ok(spec.args.includes(`${binary}:/usr/local/bin/nvpn:ro`));
	assert.ok(spec.args.includes('alpine:3.21'));
});
