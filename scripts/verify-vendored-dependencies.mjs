import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APPROVED_PACKAGES = [
	{
		name: '@fips/core',
		version: '0.0.68',
		path: 'vendor/fips/fips-core-0.0.68.tgz',
		url: 'https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.73/fips-core-0.0.68.tgz',
		sha256: 'de8592a41192ba1eda6f5e3c15aeea5f6cf1f46bb1f4c5bcc30ee26d13d9dd2f',
		sha512: 'jJYhFLNAUEGuz6mgsgQ+NiRdw2hKRcHfsjLSTVDC8TB3y8t4tM/VNeCkurE+C51fVQ/ggGW3UxVgbmImJ9x1jw==',
	},
	{
		name: '@fips/transport-ethernet',
		version: '0.0.50',
		path: 'vendor/fips/fips-transport-ethernet-0.0.50.tgz',
		url: 'https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.73/fips-transport-ethernet-0.0.50.tgz',
		sha256: 'bc3616aa6403b4ae84cc5dab68782b1e358f488ddba4b8b7d7349d88273e7035',
		sha512: 'XOm6gFLvvEfZwvAJgzeoWRxMA+9HlGc9x1fD7tE43LYyvsvROA+nKOmF4KSKUKN8xZbsJxHnizxaKPrOjyqdJQ==',
	},
	{
		name: '@fips/transport-webrtc',
		version: '0.0.72',
		path: 'vendor/fips/fips-transport-webrtc-0.0.72.tgz',
		url: 'https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.73/fips-transport-webrtc-0.0.72.tgz',
		sha256: '6289bde30519ff1f6aa61c470d273144a3018d409a17ca7bc389a43a8b3d8a2e',
		sha512: 'eRMJEh0syUEu7iR5xz5nVbiE1kQPTJuwjGyEOBA6sL1C78KbiBFvhcY/17bB6YQP8adi1Uv9gXfge3sZMBkjxA==',
	},
	{
		name: '@fips/transport-websocket',
		version: '0.0.26',
		path: 'vendor/fips/fips-transport-websocket-0.0.26.tgz',
		url: 'https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.73/fips-transport-websocket-0.0.26.tgz',
		sha256: 'e37ac16a9fdae4d186476ceac78217490530ca694468b39e8c0eba812ab99433',
		sha512: 'qzridjIguX++kpXYJr0ZKDA59LstnaKWD74unH5bWeg4/LAn1XBxNsfomJKlJeEUh4D43RuUUTfJc56mFxVJpQ==',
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
