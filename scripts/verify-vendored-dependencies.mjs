import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APPROVED_PACKAGES = [
	{
		name: '@fips/core',
		version: '0.0.64',
		path: 'vendor/fips/fips-core-0.0.64.tgz',
		url: 'https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.69/fips-core-0.0.64.tgz',
		sha256: '5bb3d371490d1c593dc4ae8f4e0f69b2d8bc439189cf2ef212056a9d471bc002',
		sha512: '5xxSTUR9/CLXlsk/N6XDtXnL7fwisgytfNF6gf9J7Jj28aroXcMivd/f8g1gUMfmZuyAZf5Lhfakh2H3qigMrw==',
	},
	{
		name: '@fips/transport-ethernet',
		version: '0.0.46',
		path: 'vendor/fips/fips-transport-ethernet-0.0.46.tgz',
		url: 'https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.69/fips-transport-ethernet-0.0.46.tgz',
		sha256: '855665957dcb58a3eca1ee0875923dd25de23344c8c90dca21aab2587dfff84f',
		sha512: 'T6wd1+6ZQ54/sf4i+ppaGq6eYvNKr53pWHkwO/7sgGWDm3QzZjtjqJs+g2Fx1Jw9N4OMq2XzjgeC+Bv2lS94Yw==',
	},
	{
		name: '@fips/transport-webrtc',
		version: '0.0.68',
		path: 'vendor/fips/fips-transport-webrtc-0.0.68.tgz',
		url: 'https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.69/fips-transport-webrtc-0.0.68.tgz',
		sha256: 'b06e57ff21991df45c589d992f342201d394a277d4b2281eb22875d868b757b5',
		sha512: 'woi2NpwbgFRg/AK9mXi6WWlbnvzIK1EGwvqQEUYGfHD2RvTK7IAxeXxSEwRnJnpffUdP05hdvVOv4y0e/mKULw==',
	},
	{
		name: '@fips/transport-websocket',
		version: '0.0.22',
		path: 'vendor/fips/fips-transport-websocket-0.0.22.tgz',
		url: 'https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.69/fips-transport-websocket-0.0.22.tgz',
		sha256: '023d00279833228764c2ddb6b13b0358deda852486217b525cbc3dc1d5e344e8',
		sha512: 'UrcCGMzlnt568WYGiwMZBxQo2WoAkUawefqTF9KgJz+hvUNpKmmBfREj9eV+/0LEGxOyYMRFuhnF+FPFAend1w==',
	},
	{
		name: 'nostr-pubsub',
		version: '0.5.45',
		path: 'vendor/nostr-pubsub-0.5.45.tgz',
		url: 'https://github.com/mmalmi/nostr-pubsub/releases/download/nostr-pubsub-ts-v0.5.45/nostr-pubsub-0.5.45.tgz',
		sha256: '439b48ce97ad5be3046ac2d73afef5ab7382338c558d910fa718ec130d94e263',
		sha512: 'OkqVide3b2jFxH5G0SDzQ35eRxDme1xDXkAL8Y85i2cWUEufb9qF0rcTVHbGSjh/sSys8V1HSX8qyu+boTWfIg==',
	},
];
const APPROVED_REMOTE_PACKAGES = [
	{
		name: '@fips/tcp',
		version: '0.2.6',
		asset: 'fips-tcp-0.2.6.tgz',
		url: 'https://github.com/mmalmi/fips-tcp/releases/download/fips-tcp-ts-v0.2.6/fips-tcp-0.2.6.tgz',
		sha256: '1945546264027dce605aaff4ff5cb535a56b847af263f90119d8cf691fa1b8d7',
		sha512: 'lXQHNwTZEyXGYWqzRlNyKpb2UgNWJOon6HljbY1F1Ey49Q9IoE/kdF84gaTkrCpMPS8M/A6y5FTaFPOLl60+bw==',
	},
];

function digests(bytes) {
	return {
		sha256: createHash('sha256').update(bytes).digest('hex'),
		sha512: createHash('sha512').update(bytes).digest('base64'),
	};
}

async function readJson(file) {
	return JSON.parse(await readFile(path.join(ROOT, file), 'utf8'));
}

const [manifest, lock] = await Promise.all([
	readJson('package.json'),
	readJson('package-lock.json'),
]);
const failures = [];
const approvedPaths = new Set(APPROVED_PACKAGES.map(({ path: archivePath }) => archivePath));
const vendoredPaths = [];
for (const directory of ['vendor', 'vendor/fips']) {
	for (const entry of await readdir(path.join(ROOT, directory), { withFileTypes: true })) {
		if (entry.isFile() && entry.name.endsWith('.tgz')) {
			vendoredPaths.push(path.posix.join(directory, entry.name));
		}
	}
}
for (const archivePath of vendoredPaths) {
	if (!approvedPaths.has(archivePath)) failures.push(`unapproved vendored archive: ${archivePath}`);
}

for (const approved of APPROVED_PACKAGES) {
	const archive = await readFile(path.join(ROOT, approved.path));
	const packageSpec = `file:${approved.path}`;
	const locked = lock.packages?.[`node_modules/${approved.name}`];
	const actual = digests(archive);
	const source = new URL(approved.url);
	if (source.protocol !== 'https:'
		|| source.hostname !== 'github.com'
		|| !source.pathname.includes('/releases/download/')
		|| path.posix.basename(source.pathname) !== path.basename(approved.path)) {
		failures.push(`${approved.name} source URL is not an immutable matching release asset`);
	}

	if (manifest.dependencies?.[approved.name] !== packageSpec) {
		failures.push(`package.json must pin ${approved.name} to ${packageSpec}`);
	}
	if (lock.packages?.['']?.dependencies?.[approved.name] !== packageSpec) {
		failures.push(`package-lock.json root must pin ${approved.name} to ${packageSpec}`);
	}
	if (locked?.version !== approved.version || locked?.resolved !== packageSpec) {
		failures.push(
			`package-lock.json must resolve ${approved.name} ${approved.version} from the vendored archive`,
		);
	}
	if (locked?.integrity !== `sha512-${approved.sha512}`) {
		failures.push(`package-lock.json ${approved.name} integrity does not match the approved archive`);
	}
	for (const algorithm of ['sha256', 'sha512']) {
		if (actual[algorithm] !== approved[algorithm]) {
			failures.push(`${approved.path} ${algorithm} does not match the approved archive`);
		}
	}
	if (process.env.VERIFY_VENDORED_REMOTE === '1') {
		const response = await fetch(approved.url, { redirect: 'follow' });
		if (!response.ok) {
			failures.push(`${approved.name} source download failed: HTTP ${response.status}`);
		} else {
			const remote = digests(new Uint8Array(await response.arrayBuffer()));
			for (const algorithm of ['sha256', 'sha512']) {
				if (remote[algorithm] !== approved[algorithm]) {
					failures.push(`${approved.name} source ${algorithm} does not match the approved archive`);
				}
			}
		}
	}
	console.log(`Verified ${approved.name} ${approved.version} (${actual.sha256}).`);
}

for (const approved of APPROVED_REMOTE_PACKAGES) {
	const locked = lock.packages?.[`node_modules/${approved.name}`];
	const source = new URL(approved.url);
	if (source.protocol !== 'https:'
		|| source.hostname !== 'github.com'
		|| !source.pathname.includes('/releases/download/')
		|| path.posix.basename(source.pathname) !== approved.asset) {
		failures.push(`${approved.name} source URL is not an immutable matching release asset`);
	}
	if (manifest.dependencies?.[approved.name] !== approved.url) {
		failures.push(`package.json must pin ${approved.name} to ${approved.url}`);
	}
	if (lock.packages?.['']?.dependencies?.[approved.name] !== approved.url) {
		failures.push(`package-lock.json root must pin ${approved.name} to ${approved.url}`);
	}
	if (locked?.version !== approved.version || locked?.resolved !== approved.url) {
		failures.push(
			`package-lock.json must resolve ${approved.name} ${approved.version} from its release asset`,
		);
	}
	if (locked?.integrity !== `sha512-${approved.sha512}`) {
		failures.push(`package-lock.json ${approved.name} integrity does not match the approved archive`);
	}
	if (process.env.VERIFY_VENDORED_REMOTE === '1') {
		const response = await fetch(approved.url, { redirect: 'follow' });
		if (!response.ok) {
			failures.push(`${approved.name} source download failed: HTTP ${response.status}`);
		} else {
			const remote = digests(new Uint8Array(await response.arrayBuffer()));
			for (const algorithm of ['sha256', 'sha512']) {
				if (remote[algorithm] !== approved[algorithm]) {
					failures.push(`${approved.name} source ${algorithm} does not match the approved archive`);
				}
			}
		}
	}
	console.log(`Verified ${approved.name} ${approved.version} (${approved.sha256}).`);
}

if (failures.length > 0) {
	console.error(
		`Vendored dependency verification failed:\n${failures.map((item) => `- ${item}`).join('\n')}`,
	);
	process.exit(1);
}
