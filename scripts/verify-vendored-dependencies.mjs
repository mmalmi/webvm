import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APPROVED_PACKAGES = [
	{
		name: '@fips/core',
		version: '0.0.65',
		path: 'vendor/fips/fips-core-0.0.65.tgz',
		url: 'https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.70/fips-core-0.0.65.tgz',
		sha256: '14e6b33c44a3a61ca91878feb4766cd8676bfbc325b837ce4791898aba19f201',
		sha512: 'TMJyKDXPvti83C1Im0h96a/ysf9Cz47jnfFAt3RfVb2KnQ6F3xejnjihzvPPN+T0gFVK6bWnYVdWBCgMIzds5g==',
	},
	{
		name: '@fips/transport-ethernet',
		version: '0.0.47',
		path: 'vendor/fips/fips-transport-ethernet-0.0.47.tgz',
		url: 'https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.70/fips-transport-ethernet-0.0.47.tgz',
		sha256: 'ea8e1919680f3947898b1905bd73e3e7fc208591b0a1e2d255003131d050bc58',
		sha512: '4on1oCLIU63sK9qezr1OkAQkkXCuFIqffqqEF9M6zboy1Y/zBt/IP9jJYcvGhCw5rCq7YpICUou/g5NGuW5ykg==',
	},
	{
		name: '@fips/transport-webrtc',
		version: '0.0.69',
		path: 'vendor/fips/fips-transport-webrtc-0.0.69.tgz',
		url: 'https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.70/fips-transport-webrtc-0.0.69.tgz',
		sha256: 'ee85748e5f837c635fa1420e64e85d0ebccdca84879ed3c3c55fff573e71d819',
		sha512: 'o0DkazRYhOkh8LerHBXIbFG6timejigDD8331py5VFGxSOOeu6yUDkQbhH4GJwA1rF8pRaqIHcV1L6pDnEzANQ==',
	},
	{
		name: '@fips/transport-websocket',
		version: '0.0.23',
		path: 'vendor/fips/fips-transport-websocket-0.0.23.tgz',
		url: 'https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.70/fips-transport-websocket-0.0.23.tgz',
		sha256: '415950d1c55e79b9367e6873a1706285dd811e91498f405e4e0a90d1d86cc549',
		sha512: 'UZy48N4j7GZVYkdwH0frLXgLiOIfB7XsUSo67ef6NdHrb3vjgNFF7vIRUH5nthEPHwn6WH1TiCiEYTofFndnlQ==',
	},
	{
		name: 'nostr-pubsub',
		version: '0.5.53',
		path: 'vendor/nostr-pubsub-0.5.53.tgz',
		url: 'https://github.com/mmalmi/nostr-pubsub/releases/download/nostr-pubsub-ts-v0.5.53/nostr-pubsub-0.5.53.tgz',
		sha256: 'c993e57e1463df4d665ea9c87655efdfa7edcfd44bca04a320297c9b2b737060',
		sha512: 'coenCG4rJtwZXc7nODi30yxB/Xz3Phr/kheO6Z/PBAuXFuES/qitjwfvaJYRRjyExSL+fWUjf4S+Eo6IrCs2BA==',
	},
];
const APPROVED_REMOTE_PACKAGES = [
	{
		name: '@fips/tcp',
		version: '0.2.9',
		asset: 'fips-tcp-0.2.9.tgz',
		url: 'https://github.com/mmalmi/fips-tcp/releases/download/fips-tcp-ts-v0.2.9/fips-tcp-0.2.9.tgz',
		sha256: '3f1f7928f5280ee0e0798015055d8be59aecf9efe14b7f592c9677cb7fab5488',
		sha512: 'Nw4UVlH20mUXZSN0I5YcilDMA3zaYKx+etTx0+RNm1xCiwlFKnbP0yfqd4eygZWhxbQj1TFC5nFhS6xsMJ2N/w==',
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
