import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APPROVED_PACKAGES = [
	{
		name: '@fips/core',
		version: '0.0.63',
		path: 'vendor/fips/fips-core-0.0.63.tgz',
		url: 'https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.68/fips-core-0.0.63.tgz',
		sha256: 'ab568512bf088abe7e64123290fa59bade277553190bf016856d87503f682632',
		sha512: 'EJ28RIWragrET0stR4rkdiOP3bsjUqOBEH0ARy7/t/uj0nbihpk4Tmo7wQWJKyFxhJvwsx4mgHp36oAiAY+/wQ==',
	},
	{
		name: '@fips/transport-ethernet',
		version: '0.0.45',
		path: 'vendor/fips/fips-transport-ethernet-0.0.45.tgz',
		url: 'https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.68/fips-transport-ethernet-0.0.45.tgz',
		sha256: '81072369614e77bc05c4c7f4f14b888551259e68bbbdcef6b599feb0a7138fae',
		sha512: '6NNm/kldd8NVSv4KWa1Y9sno/PpUj6CbM416gHXqHW7U6P/ji+KhhtqW/23/6vBrMDEmCAGRD+naz2G1Yjl7Jw==',
	},
	{
		name: '@fips/transport-webrtc',
		version: '0.0.67',
		path: 'vendor/fips/fips-transport-webrtc-0.0.67.tgz',
		url: 'https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.68/fips-transport-webrtc-0.0.67.tgz',
		sha256: '05618c7979e13f56fd3d7a6dc5baa6a62777367911deb2a2737cb074d4341fca',
		sha512: '6lkUOomu42dPlZ5UntKAsVsD1fTwOGGNtyTlFy/EhWNzcXa+aJBdR8I5K7qlWbEFyd532mPERW+SgpuMv6YzTQ==',
	},
	{
		name: '@fips/transport-websocket',
		version: '0.0.21',
		path: 'vendor/fips/fips-transport-websocket-0.0.21.tgz',
		url: 'https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.68/fips-transport-websocket-0.0.21.tgz',
		sha256: 'da0c09f616d2c71c08033fd457a4a78af1ca53ee8179f8a2cd4f0cf02f415066',
		sha512: 'dZgeF9KeRJv0lEJ1UHKWCWuYVP1+G1DHALHgdPZZDsx7+grVrpc84HrH+qSM7nu/b69XP3FD5puwi5/SRx+qaA==',
	},
	{
		name: 'nostr-pubsub',
		version: '0.5.44',
		path: 'vendor/nostr-pubsub-0.5.44.tgz',
		url: 'https://github.com/mmalmi/nostr-pubsub/releases/download/nostr-pubsub-ts-v0.5.44/nostr-pubsub-0.5.44.tgz',
		sha256: '970d5aa8c8e892422e19d6a375834c6114825f2e6296a74c815e0247b22f253c',
		sha512: 'UUvj/uzszzpM31coSwN8XlHdMzs52Ig284bQE5bj5Gm/O4QNGaiARs6ZF3xAPYbuww2JVaWmZY7mWemhe3OHrg==',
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
