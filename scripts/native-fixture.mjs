import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

function required(env, name) {
	const value = env[name]?.trim();
	if (!value) throw new Error(`${name} is required`);
	return value;
}

function run(command, args, cwd) {
	return execFileSync(command, args, { cwd, encoding: 'utf8', timeout: 30_000 }).trim();
}

function regularFile(value, name, { executable = false } = {}) {
	const file = path.resolve(value);
	let metadata;
	try {
		metadata = statSync(file);
	} catch {
		throw new Error(`${name} is unavailable: ${file}`);
	}
	if (!metadata.isFile() || (executable && (metadata.mode & 0o111) === 0)) {
		throw new Error(`${name} must be ${executable ? 'an executable' : 'a'} file: ${file}`);
	}
	return realpathSync(file);
}

export function nativeDockerImage(env = process.env) {
	return env.NVPN_WEBVM_DOCKER_IMAGE?.trim() || '';
}

export function nativeCommand(binary, args, env = process.env) {
	const executor = env.NVPN_WEBVM_NATIVE_EXECUTOR?.trim();
	return executor
		? [regularFile(executor, 'NVPN_WEBVM_NATIVE_EXECUTOR', { executable: true }), [binary, ...args]]
		: [binary, args];
}

function nativeVersionCommand(binary, args, env = process.env) {
	if (env.NVPN_WEBVM_NATIVE_EXECUTOR?.trim()) {
		return nativeCommand(binary, args, env);
	}
	const dockerImage = nativeDockerImage(env);
	if (dockerImage) {
		return [
			env.DOCKER?.trim() || 'docker',
			[
				'run', '--rm',
				'-v', `${binary}:/usr/local/bin/nvpn:ro`,
				dockerImage,
				'/usr/local/bin/nvpn',
				...args,
			],
		];
	}
	return [binary, args];
}

function section(source, name) {
	const marker = `[${name}]\n`;
	const start = source.indexOf(marker);
	if (start < 0) throw new Error(`Native source is missing [${name}]`);
	const contents = source.slice(start + marker.length);
	const end = contents.search(/^\[/mu);
	return end < 0 ? contents : contents.slice(0, end);
}

function exactDependency(source, name) {
	const declarations = section(source, 'workspace.dependencies').split('\n');
	const line = declarations.find((candidate) => [name, `nvpn-${name}`].includes(candidate.split('=')[0].trim()));
	const version = line?.match(/(?:version\s*=\s*)?"=([^"]+)"/u)?.[1];
	if (!version) throw new Error(`${name} must be exactly pinned in native workspace dependencies`);
	return { name: line.match(/package\s*=\s*"([^"]+)"/u)?.[1] || line.split('=')[0].trim(), version };
}

function lockRecord(source, name) {
	const block = source.split('[[package]]').slice(1).find(
		(candidate) => candidate.match(/^\s*name\s*=\s*"([^"]+)"/u)?.[1] === name,
	);
	if (!block) throw new Error(`Native Cargo.lock is missing ${name}`);
	const value = (field) => block.match(new RegExp(`^${field}\\s*=\\s*"([^"]+)"`, 'mu'))?.[1];
	const record = {
		version: value('version'),
		source: value('source'),
		checksum: value('checksum'),
	};
	if (record.source !== 'registry+https://github.com/rust-lang/crates.io-index'
		|| !/^[0-9a-f]{64}$/u.test(record.checksum || '')) {
		throw new Error(`${name} must resolve from the checksummed crates.io registry`);
	}
	return record;
}

export function inspectNativeFixture(env = process.env) {
	const binary = regularFile(required(env, 'NVPN_WEBVM_NVPN_BIN'), 'NVPN_WEBVM_NVPN_BIN', {
		executable: true,
	});
	const manifest = regularFile(
		required(env, 'NVPN_APP_CORE_MANIFEST'),
		'NVPN_APP_CORE_MANIFEST',
	);
	const expectedCommit = required(env, 'NVPN_WEBVM_NATIVE_SOURCE_SHA').toLowerCase();
	const expectedFipsVersion = required(env, 'NVPN_WEBVM_FIPS_VERSION');
	const sourceMode = env.NVPN_WEBVM_NATIVE_SOURCE_MODE || 'published';
	if (!['published', 'candidate'].includes(sourceMode)) {
		throw new Error('NVPN_WEBVM_NATIVE_SOURCE_MODE must be published or candidate');
	}
	if (!/^[0-9a-f]{40}$/u.test(expectedCommit)) {
		throw new Error('NVPN_WEBVM_NATIVE_SOURCE_SHA must be a full 40-character commit');
	}

	const repository = realpathSync(
		run('git', ['-C', path.dirname(manifest), 'rev-parse', '--show-toplevel']),
	);
	const relativeManifest = path.relative(repository, manifest);
	if (relativeManifest !== 'crates/nostr-vpn-app-core/Cargo.toml') {
		throw new Error(`NVPN_APP_CORE_MANIFEST is not the canonical app-core manifest: ${manifest}`);
	}
	const sourceCommit = run('git', ['-C', repository, 'rev-parse', 'HEAD']).toLowerCase();
	if (sourceCommit !== expectedCommit) {
		throw new Error(`Native source is ${sourceCommit}, expected ${expectedCommit}`);
	}
	if (run('git', ['-C', repository, 'status', '--porcelain', '--untracked-files=all'])) {
		throw new Error(`Native source must be clean at ${expectedCommit}`);
	}
	const publicRefs = run('git', [
		'-C', repository,
		'for-each-ref',
		'--format=%(refname)',
		`--contains=${expectedCommit}`,
		'refs/remotes',
	]).split('\n').filter(Boolean);
	const publicRef = env.NVPN_WEBVM_NATIVE_PUBLIC_REF?.trim();
	if (sourceMode === 'published') {
		if (publicRef) {
			if (!/^refs\/(?:heads|tags)\//u.test(publicRef)) throw new Error('Native public ref must be a full branch ref or release tag ref');
			run('git', ['check-ref-format', publicRef], repository);
			const peeled = `${publicRef}^{}`;
			const published = run('git', ['ls-remote', '--exit-code',
				'https://github.com/mmalmi/nostr-vpn.git', publicRef, peeled], repository);
			const refs = new Map(published.split('\n').map((line) => {
				const [commit, ref] = line.split('\t');
				return [ref, commit];
			}));
			if ((refs.get(peeled) || refs.get(publicRef)) !== expectedCommit) {
				throw new Error(`Native public ref does not match ${expectedCommit}`);
			}
		} else if (!publicRefs.some((ref) => /^refs\/remotes\/(?:github|origin)\/(?:main|master)$/u.test(ref))) {
			throw new Error(`${expectedCommit} is not present on a canonical public remote-tracking branch`);
		}
	}

	const workspaceManifest = readFileSync(path.join(repository, 'Cargo.toml'), 'utf8');
	const workspaceVersion = section(workspaceManifest, 'workspace.package')
		.match(/^version\s*=\s*"([^"]+)"/mu)?.[1];
	if (!workspaceVersion) throw new Error('Native workspace version is missing');
	const core = exactDependency(workspaceManifest, 'fips-core');
	const endpoint = exactDependency(workspaceManifest, 'fips-endpoint');
	if (core.version !== expectedFipsVersion || endpoint.version !== expectedFipsVersion) {
		throw new Error(`Native source pins FIPS ${core.version}/${endpoint.version}, expected ${expectedFipsVersion}`);
	}

	const cargoLock = readFileSync(path.join(repository, 'Cargo.lock'), 'utf8');
	const fipsCore = lockRecord(cargoLock, core.name);
	const fipsEndpoint = lockRecord(cargoLock, endpoint.name);
	if (fipsCore.version !== expectedFipsVersion || fipsEndpoint.version !== expectedFipsVersion) {
		throw new Error('Native Cargo.lock does not resolve the expected FIPS release');
	}
	const nvpnVersion = run(...nativeVersionCommand(binary, ['--version'], env))
		.match(/^nvpn\s+([^\s]+)$/u)?.[1];
	if (nvpnVersion !== workspaceVersion) {
		throw new Error(`nVPN binary is ${nvpnVersion || 'unknown'}, expected ${workspaceVersion}`);
	}
	const nvpnSha256 = createHash('sha256').update(readFileSync(binary)).digest('hex');

	return {
		binary,
		manifest,
		repository,
		sourceCommit,
		sourceMode,
		publicRefs,
		publicRef,
		nvpnVersion,
		nvpnSha256,
		fipsCore,
		fipsEndpoint,
	};
}
