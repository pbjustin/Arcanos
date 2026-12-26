import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type ClientRequest, type IncomingHttpHeaders, type IncomingMessage, type RequestOptions } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

import { ipKeyGenerator } from 'express-rate-limit';
import { Address4, Address6 } from 'ip-address';
import express from 'express';
import { Agent, fetch as undiciFetch } from 'undici';

type Severity = 'info' | 'low' | 'moderate' | 'high' | 'critical';

type AuditVulnerability = {
  name: string;
  severity: Severity;
  via: Array<
    | string
    | {
        name: string;
        dependency: string;
        severity: Severity;
        source: number;
        url: string;
      }
  >;
  nodes: string[];
  fixAvailable: boolean | Record<string, unknown>;
};

const auditPolicyScriptPath = fileURLToPath(
  new URL('../scripts/check-npm-audit.js', import.meta.url),
);
const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));
const severities: Severity[] = [
  'info',
  'low',
  'moderate',
  'high',
  'critical',
];

function runAuditScript(args: string[]) {
  return spawnSync(process.execPath, [auditPolicyScriptPath, ...args], {
    cwd: repositoryRoot,
    encoding: 'utf8',
  });
}

function runAuditReportText(reportText: string) {
  const directory = mkdtempSync(path.join(tmpdir(), 'arcanos-audit-policy-'));
  const reportPath = path.join(directory, 'audit.json');

  try {
    writeFileSync(reportPath, reportText, 'utf8');
    return runAuditScript([reportPath]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function runAuditReport(report: unknown) {
  return runAuditReportText(JSON.stringify(report));
}

function completeAuditReport(
  vulnerabilities: Record<string, unknown>,
): Record<string, unknown> {
  const counts: Record<Severity | 'total', number> = {
    info: 0,
    low: 0,
    moderate: 0,
    high: 0,
    critical: 0,
    total: Object.keys(vulnerabilities).length,
  };

  for (const vulnerability of Object.values(vulnerabilities)) {
    if (
      vulnerability &&
      typeof vulnerability === 'object' &&
      !Array.isArray(vulnerability) &&
      'severity' in vulnerability &&
      severities.includes(vulnerability.severity as Severity)
    ) {
      counts[vulnerability.severity as Severity] += 1;
    }
  }

  return {
    auditReportVersion: 2,
    vulnerabilities,
    metadata: { vulnerabilities: counts },
  };
}

function advisory(
  name: string,
  severity: Severity = 'high',
): AuditVulnerability {
  return {
    name,
    severity,
    via: [
      {
        name,
        dependency: name,
        severity,
        source: 9_999_999,
        url: 'https://github.com/advisories/GHSA-xxxx-yyyy-zzzz',
      },
    ],
    nodes: [`node_modules/${name}`],
    fixAvailable: false,
  };
}

function parseStdout(result: { stdout: string; stderr: string }) {
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error(
      [
        'Failed to parse audit policy output as JSON.',
        `Stdout: ${result.stdout || '<empty>'}`,
        `Stderr: ${result.stderr || '<empty>'}`,
      ].join('\n'),
    );
  }
}

describe('npm audit policy', () => {
  it('accepts a complete clean audit report without exceptions', () => {
    const result = runAuditReport(completeAuditReport({}));

    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(parseStdout(result)).toEqual({
      auditReportVersion: 2,
      ignored: [],
      actionable: [],
    });
  });

  it.each(severities)('makes every %s vulnerability actionable', severity => {
    const vulnerability = advisory('unexpected-package', severity);
    const result = runAuditReport(
      completeAuditReport({ 'unexpected-package': vulnerability }),
    );

    expect(result.status).toBe(1);
    expect(result.stderr).toBe('');
    expect(parseStdout(result)).toEqual({
      auditReportVersion: 2,
      ignored: [],
      actionable: [
        {
          name: 'unexpected-package',
          severity,
          via: [
            {
              name: 'unexpected-package',
              source: 9_999_999,
              url: 'https://github.com/advisories/GHSA-xxxx-yyyy-zzzz',
            },
          ],
          fixAvailable: false,
          nodes: ['node_modules/unexpected-package'],
        },
      ],
    });
  });

  it.each(['brace-expansion', 'fast-uri', 'ip-address', 'undici'])(
    'does not retain an exception for %s',
    packageName => {
      const vulnerability = advisory(packageName);
      const result = runAuditReport(
        completeAuditReport({ [packageName]: vulnerability }),
      );

      expect(result.status).toBe(1);
      expect(parseStdout(result)).toMatchObject({
        ignored: [],
        actionable: [{ name: packageName, severity: 'high' }],
      });
    },
  );

  it('preserves direct and propagated evidence for actionable findings', () => {
    const direct = advisory('direct-package', 'critical');
    direct.fixAvailable = {
      name: 'direct-package',
      version: '2.0.0',
      isSemVerMajor: true,
    };
    const propagated: AuditVulnerability = {
      name: 'parent-package',
      severity: 'critical',
      via: ['direct-package'],
      nodes: ['node_modules/parent-package'],
      fixAvailable: true,
    };
    const result = runAuditReport(
      completeAuditReport({
        'direct-package': direct,
        'parent-package': propagated,
      }),
    );

    expect(result.status).toBe(1);
    expect(parseStdout(result).actionable).toEqual([
      expect.objectContaining({
        name: 'direct-package',
        severity: 'critical',
        fixAvailable: {
          name: 'direct-package',
          version: '2.0.0',
          isSemVerMajor: true,
        },
        nodes: ['node_modules/direct-package'],
      }),
      {
        name: 'parent-package',
        severity: 'critical',
        via: ['direct-package'],
        fixAvailable: true,
        nodes: ['node_modules/parent-package'],
      },
    ]);
  });

  it.each([
    null,
    [],
    {},
    { auditReportVersion: 1, vulnerabilities: {}, metadata: {} },
    { auditReportVersion: 2, vulnerabilities: {} },
    {
      auditReportVersion: 2,
      vulnerabilities: [],
      metadata: { vulnerabilities: {} },
    },
    {
      auditReportVersion: 2,
      vulnerabilities: {},
      metadata: { vulnerabilities: { total: 0 } },
    },
  ])('fails closed for an incomplete report: %p', report => {
    const result = runAuditReport(report);

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(
      'npm audit report is not a complete version 2 vulnerability report',
    );
  });

  it('fails closed when metadata counts contradict vulnerability records', () => {
    const report = completeAuditReport({ package: advisory('package', 'high') });
    const metadata = report.metadata as {
      vulnerabilities: Record<string, number>;
    };
    metadata.vulnerabilities.high = 0;
    metadata.vulnerabilities.low = 1;
    const result = runAuditReport(report);

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(
      'npm audit report is not a complete version 2 vulnerability report',
    );
  });

  it('fails closed for an unrecognized vulnerability severity', () => {
    const report = completeAuditReport({ package: advisory('package') });
    (report.vulnerabilities as Record<string, AuditVulnerability>)[
      'package'
    ].severity = 'unknown' as Severity;
    const result = runAuditReport(report);

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(
      'npm audit report is not a complete version 2 vulnerability report',
    );
  });

  it('fails closed for empty, malformed, missing, or omitted input', () => {
    const empty = runAuditReportText('');
    const malformed = runAuditReportText('{');
    const missing = runAuditScript([
      path.join(tmpdir(), 'arcanos-missing-audit-report.json'),
    ]);
    const omitted = runAuditScript([]);

    expect(empty.status).toBe(1);
    expect(empty.stderr).toContain('npm audit report is empty');
    expect(malformed.status).toBe(1);
    expect(malformed.stderr).toContain('npm audit report is not valid JSON');
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('npm audit report is missing or unreadable');
    expect(omitted.status).toBe(1);
    expect(omitted.stderr).toContain(
      'Usage: node scripts/check-npm-audit.js <audit-report.json>',
    );
  });

  it('pins patched dependency artifacts and reviewed parent packages', () => {
    const rootPackage = JSON.parse(
      readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8'),
    );
    const runtimePackage = JSON.parse(
      readFileSync(
        path.join(repositoryRoot, 'arcanos-ai-runtime/package.json'),
        'utf8',
      ),
    );
    const vendorPackage = JSON.parse(
      readFileSync(
        path.join(repositoryRoot, 'vendor/minimatch-9.0.7/package.json'),
        'utf8',
      ),
    );
    const packageLock = JSON.parse(
      readFileSync(path.join(repositoryRoot, 'package-lock.json'), 'utf8'),
    );
    const runtimePackageLock = JSON.parse(
      readFileSync(
        path.join(repositoryRoot, 'arcanos-ai-runtime/package-lock.json'),
        'utf8',
      ),
    );

    const semverArtifact = {
      version: '7.8.6',
      resolved: 'https://registry.npmjs.org/semver/-/semver-7.8.6.tgz',
      integrity:
        'sha512-9lpSSU4Mly3mrtruwLs1eLK6+gzbzqeBFwRNjIjE+9LuDpWdYctrQlQ3ej1Ilgi7gknpsTRnPoLP8DpCHqHIJw==',
    };
    // Check the actual parser behind BullMQ's parseExpression adapter in both install layouts.
    for (const [manifest, lock, prefix] of [
      [rootPackage, packageLock, 'arcanos-ai-runtime/'],
      [runtimePackage, runtimePackageLock, ''],
    ] as const) {
      const adapter = `${prefix}src/compat/bullmq-cron-parser`;
      expect(manifest.overrides.bullmq).toEqual({
        'cron-parser@4.9.0': `file:${adapter}`,
        semver: semverArtifact.resolved,
      });
      expect(lock.packages['node_modules/bullmq/node_modules/semver'] ?? lock.packages['node_modules/semver'])
        .toMatchObject(semverArtifact);
      expect(lock.packages['node_modules/bullmq/node_modules/cron-parser'] ?? lock.packages['node_modules/cron-parser'])
        .toMatchObject({ link: true, resolved: adapter });
      expect(lock.packages[`${adapter}/node_modules/cron-parser`] ?? lock.packages[`${prefix}node_modules/cron-parser`])
        .toMatchObject({
          version: '5.10.1',
          resolved: 'https://registry.npmjs.org/cron-parser/-/cron-parser-5.10.1.tgz',
          integrity: 'sha512-pKRrRagItwk9rGIStcUyMxFX34x56zoX3KDf9HJ4ttwkXIK1qxK63EvXvEDmlxI9AdPJ+Y7TEKRftRlW5eSS7A==',
        });
    }
    const fastUriArtifact = {
      version: '3.1.9',
      resolved:
        'https://registry.npmjs.org/fast-uri/-/fast-uri-3.1.9.tgz',
      integrity:
        'sha512-hS/0Wt3Ya043oKXs0sIxrMpKQITXhMLIrVAKKXi4gozGC9v7YRWVnXIZzjNPTO02M9BdxLCWqK1yRXgNziVyJQ==',
    };
    expect(rootPackage.dependencies.zod).toBe('4.6.7');
    expect(packageLock.packages[''].dependencies.zod).toBe('4.6.7');
    expect(packageLock.packages['node_modules/zod']).toMatchObject({
      version: '4.6.7',
      resolved: 'https://registry.npmjs.org/zod/-/zod-4.6.7.tgz'
    });
    const rootQsArtifact = {
      version: '6.16.1',
      resolved: 'https://registry.npmjs.org/qs/-/qs-6.16.1.tgz',
      integrity:
        'sha512-5Px6J7rfHBAGUhNQ3es4YzcOdBBw0SDcVtThJml4RdnKw4tKs2epA0kPZ+K8X+WiHktT93RHVcQ/3ym5aTCgtg==',
    };
    const runtimeQsArtifact = {
      version: '6.16.1',
      resolved:
        'https://codeload.github.com/ljharb/qs/tar.gz/2471b66ae696a8a10915c01453ae2c0f139a5adc',
      integrity:
        'sha512-s082mna3dbLUWjaOGT9RX2jm/iJIkC8hGvHNT5m/IcnSfU3+nKvLz6oziAji7SmOOAfYATsUlU5jZ5s49Y4K2A==',
    };
    const proxyAddrArtifact = {
      version: '2.0.8',
      resolved: 'https://registry.npmjs.org/proxy-addr/-/proxy-addr-2.0.8.tgz',
      integrity:
        'sha512-5nnx0yGyVUcY6t9RnWcARWtwT9F1D8O9rt08htPvnd49W1IgZtmLkhu9WfMzQj1cFxjHIO6connUNVW5k7AVyQ==',
    };

    expect(rootPackage.overrides).toMatchObject({
      'express-rate-limit': '8.3.0',
      'fast-uri': fastUriArtifact.resolved,
      'ip-address': 'https://registry.npmjs.org/ip-address/-/ip-address-10.7.4.tgz',
      qs: rootQsArtifact.resolved,
      undici: 'https://registry.npmjs.org/undici/-/undici-7.30.1.tgz',
      express: { 'body-parser': '1.20.9' },
      '@modelcontextprotocol/sdk': {
        express: { 'body-parser': '2.4.0' },
      },
    });
    expect(runtimePackage.overrides).toMatchObject({
      qs: runtimeQsArtifact.resolved,
    });
    expect(rootPackage.overrides['brace-expansion']).toBeUndefined();
    expect(vendorPackage.dependencies['brace-expansion']).toBe('5.0.12');

    const expectedLockIdentities = {
      'node_modules/axios': {
        version: '1.22.0',
        resolved: 'https://registry.npmjs.org/axios/-/axios-1.22.0.tgz',
        integrity: 'sha512-lVasoE0YvI6ep7jo1dAsukB7lV6VO7uqQZv03ylIc4g7Y2Vamnl0Fim+EBPgp24gUPgqbDXRAMvynAW4KK119g==',
      },
      'node_modules/hono': {
        version: '4.13.26',
        resolved: 'https://registry.npmjs.org/hono/-/hono-4.13.26.tgz',
        integrity: 'sha512-VHFrQfA69ha3J0bpxZ0P0GgoKVv6vMH6kmhYC5jmWfRrDt3z5GspR7UrCSyDAc63reI9VvsfdWvPUXjzNU3xYQ==',
      },
      'node_modules/parse5': {
        version: '8.1.1',
        resolved: 'https://registry.npmjs.org/parse5/-/parse5-8.1.1.tgz',
        integrity: 'sha512-EcR/6WDcU7b2N3vQSxKALCk9lXGtUMQxXio008OEMBE0kavu/7JLfBEeFPzi43nMqVDSbEn3QCK+BMCc9zO//w==',
      },
      'node_modules/domutils': {
        version: '4.1.2',
        resolved: 'https://registry.npmjs.org/domutils/-/domutils-4.1.2.tgz',
        integrity: 'sha512-oSgrKh9KaGyxAsJSThQksmgAExC1H+pns6jiR63KYshmOIO96L5mt77RwcjsVT9SyRH/AyjLOVqORK49HQ+XAg==',
      },
      'node_modules/@modelcontextprotocol/sdk': {
        version: '1.32.2',
        resolved: 'https://registry.npmjs.org/@modelcontextprotocol/sdk/-/sdk-1.32.2.tgz',
        integrity:
          'sha512-SWsVtH/0vULSQStoZ6xxH2K09Li8fXYTMC64ZeogCdpZ3XSi1eCPOByV1OpuJxuI3OcmHhosDWYyii07tpPsLw==',
      },
      'vendor/minimatch-9.0.7/node_modules/brace-expansion': {
        version: '5.0.12',
        resolved:
          'https://registry.npmjs.org/brace-expansion/-/brace-expansion-5.0.12.tgz',
        integrity:
          'sha512-YovQ3rzhaLMIrDjNDMkNS01tea93qhEhG5xy8f6+R0l+dw3Ki+5sCoIoI942iuLZTHWogWktgwVDhU09iNEimQ==',
      },
      'node_modules/express-rate-limit': {
        version: '8.3.0',
        resolved:
          'https://registry.npmjs.org/express-rate-limit/-/express-rate-limit-8.3.0.tgz',
        integrity:
          'sha512-KJzBawY6fB9FiZGdE/0aftepZ91YlaGIrV8vgblRM3J8X+dHx/aiowJWwkx6LIGyuqGiANsjSwwrbb8mifOJ4Q==',
      },
      'node_modules/fast-uri': fastUriArtifact,
      'node_modules/ip-address': {
        version: '10.7.4',
        resolved:
          'https://registry.npmjs.org/ip-address/-/ip-address-10.7.4.tgz',
        integrity:
          'sha512-DWBMKyeM25D70nrIiTkgQth59/G+naKOTep6huF9j+GmeK3DMD60Zvxg5d5qQnz+38AHgou6ean2LECX+lrKDg==',
      },
      'node_modules/undici': {
        version: '7.30.1',
        resolved:
          'https://registry.npmjs.org/undici/-/undici-7.30.1.tgz',
        integrity:
          'sha512-03KrMbjIFDWQR5RNPrSw3bd1r12JpyFQl9/yxjUbJtqkjmllqC5lFjZh6ujeuJCKr8EOQvRW872Oy/az+nLYxg==',
      },
      'node_modules/body-parser': {
        version: '1.20.9',
        resolved: 'https://registry.npmjs.org/body-parser/-/body-parser-1.20.9.tgz',
        integrity:
          'sha512-FISIQxV5u91Y9gvuFq3q/tA/qTqLJn3AhRcEvyozyhJTh5OBFFtv827AdHU7Rbyct4r+Ba1/99oFa1Y3yuFsdw==',
      },
      'node_modules/@modelcontextprotocol/sdk/node_modules/body-parser': {
        version: '2.4.0',
        resolved: 'https://registry.npmjs.org/body-parser/-/body-parser-2.4.0.tgz',
        integrity:
          'sha512-Ifk1KcLrxaGt1occQagQNFNNOqRt1LFuehEnHHzB8Z6cRgIxRU1TBaiIsUiCdA+gy5PL7Y1IX31DNKkRmxtXjQ==',
      },
      'node_modules/qs': rootQsArtifact,
      'node_modules/proxy-addr': proxyAddrArtifact,
    };
    for (const [node, identity] of Object.entries(expectedLockIdentities)) {
      expect(packageLock.packages[node]).toMatchObject(identity);
    }

    expect(packageLock.packages['node_modules/ajv'].version).toBe('8.20.0');
    expect(packageLock.packages['node_modules/cheerio'].version).toBe('1.2.0');
    expect(rootPackage.overrides['@modelcontextprotocol/sdk'].hono)
      .toBe(expectedLockIdentities['node_modules/hono'].resolved);
    for (const parent of ['cheerio', 'cheerio-select', 'css-select', 'htmlparser2']) {
      expect(packageLock.packages[`node_modules/${parent}/node_modules/domutils`])
        .toMatchObject({ link: true, resolved: 'vendor/cheerio-domutils' });
    }
    expect(runtimePackageLock.packages['node_modules/qs']).toMatchObject(
      runtimeQsArtifact,
    );
    expect(runtimePackageLock.packages['node_modules/proxy-addr']).toMatchObject(
      proxyAddrArtifact,
    );
    expect(runtimePackageLock.packages['node_modules/express'].version).toBe(
      '4.22.2',
    );
    expect(runtimePackageLock.packages['node_modules/express/node_modules/body-parser']
      ?? runtimePackageLock.packages['node_modules/body-parser'])
      .toMatchObject(expectedLockIdentities['node_modules/body-parser']);
  });

  it('keeps Cheerio selectors and both BullMQ cron schedulers working without a Redis connection', () => {
    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', `
      import assert from 'node:assert/strict';
      import { createRequire } from 'node:module';
      import { load } from 'cheerio';
      const require = createRequire(import.meta.url);
      const { defaultRepeatStrategy, getNextMillis } = require('bullmq');
      for (const next of [defaultRepeatStrategy, getNextMillis]) {
        const now = Date.UTC(2026, 0, 5, 10, 1);
        assert.equal(next(now, { pattern: '*/15 * * * *', tz: 'UTC' }), Date.UTC(2026, 0, 5, 10, 15));
      }
      for (const parse of [load, require('cheerio').load]) {
        const $ = parse('<section><p>first</p><p>second &amp; last</p></section>', { sourceCodeLocationInfo: true });
        const match = $('section > p').filter(':last');
        assert.equal(match.text(), 'second & last');
        assert.equal(match[0].sourceCodeLocation.startOffset, 21);
        assert.equal(match.prev().text(), 'first');
      }
    `], { cwd: repositoryRoot, encoding: 'utf8', timeout: 15_000 });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('rejects spoofed forwarding trust from short IPv4-mapped IPv6 subnets', () => {
    const app = express();
    app.set('trust proxy', ['::ffff:10.0.0.0/8']);
    const shortPrefixTrust = app.get('trust proxy fn') as (address: string) => boolean;

    expect(shortPrefixTrust('203.0.113.9')).toBe(false);
    expect(shortPrefixTrust('::ffff:203.0.113.9')).toBe(false);
    expect(shortPrefixTrust('10.0.0.1')).toBe(false);

    app.set('trust proxy', ['::ffff:10.0.0.0/104']);
    const mappedTrust = app.get('trust proxy fn') as (address: string) => boolean;

    expect(mappedTrust('10.0.0.1')).toBe(true);
    expect(mappedTrust('::ffff:10.0.0.1')).toBe(true);
    expect(mappedTrust('203.0.113.9')).toBe(false);
    expect(mappedTrust('::ffff:203.0.113.9')).toBe(false);
  });

  it.each([
    { manifest: 'package.json', encodeValuesOnly: false },
    { manifest: 'package.json', encodeValuesOnly: true },
    { manifest: 'arcanos-ai-runtime/package.json', encodeValuesOnly: false },
    { manifest: 'arcanos-ai-runtime/package.json', encodeValuesOnly: true },
  ])('contains hostile comma-array coercion in $manifest (encodeValuesOnly=$encodeValuesOnly)', ({ manifest, encodeValuesOnly }) => {
    const installedQs = createRequire(path.join(repositoryRoot, manifest))('qs') as {
      stringify: (value: unknown, options: { arrayFormat: 'comma'; encodeValuesOnly: boolean }) => string;
      parse: (value: string) => unknown;
    };
    const options = { arrayFormat: 'comma' as const, encodeValuesOnly };
    expect(() => installedQs.stringify({ a: [{ toString: 'x' }] }, options)).not.toThrow();
    expect(installedQs.stringify({ a: ['x', 'y'] }, options)).toBe(encodeValuesOnly ? 'a=x,y' : 'a=x%2Cy');
    expect(installedQs.parse('a[b]=c&list[]=x&list[]=y')).toEqual({ a: { b: 'c' }, list: ['x', 'y'] });
  });

  it('preserves mapped IPv4 identities and IPv6 subnet grouping', () => {
    expect(ipKeyGenerator('::ffff:203.0.113.10', 64)).toBe('203.0.113.10');
    expect(ipKeyGenerator('::ffff:203.0.113.11', 64)).toBe('203.0.113.11');

    const firstSubnetKey = ipKeyGenerator('2001:db8:abcd:12::1', 64);
    const sameSubnetKey = ipKeyGenerator('2001:db8:abcd:12:ffff::2', 64);
    const otherSubnetKey = ipKeyGenerator('2001:db8:abcd:13::1', 64);

    expect(firstSubnetKey).toBe('2001:db8:abcd:12::/64');
    expect(sameSubnetKey).toBe(firstSubnetKey);
    expect(otherSubnetKey).toBe('2001:db8:abcd:13::/64');
    expect(otherSubnetKey).not.toBe(firstSubnetKey);
  });

  it.each([
    ['fe7f::1', false],
    ['fe80::1', true],
    ['fe81::1', true],
    ['febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff', true],
    ['fec0::1', false],
  ])('classifies the complete IPv6 link-local boundary: %s', (address, expected) => {
    expect(new Address6(address as string).isLinkLocal()).toBe(expected);
  });

  it('recognizes local-use NAT64 and rejects cross-family subnet membership', () => {
    expect(new Address6('64:ff9b:1:7f00:0:100::').isPrivate()).toBe(true);
    const ipv6 = new Address6('a00::1');
    const ipv4Subnet = new Address4('10.0.0.0/8');
    expect(ipv6.isInSubnet(ipv4Subnet)).toBe(false);
    expect(ipv6.isHostInSubnet(ipv4Subnet)).toBe(false);
    expect(new Address4('32.1.13.184').isInSubnet(new Address6('2001:db8::/32'))).toBe(false);
  });

  it('rejects overlong IPv6 input without expanding diagnostic markup', () => {
    try {
      new Address6('!'.repeat(100));
      throw new Error('Expected invalid address to be rejected');
    } catch (error) {
      expect(error).toMatchObject({ name: 'AddressError' });
      expect((error as { parseMessage?: string }).parseMessage).toBeUndefined();
    }
  });

  it('uses npm-installed Undici for loopback fetch and in-flight body cancellation', async () => {
    const server = createServer((request, response) => {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      if (request.url === '/pending') response.write('{');
      else response.end('{"ok":true}');
    });
    const dispatcher = new Agent();
    const controller = new AbortController();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address() as { port: number };
    const url = `http://127.0.0.1:${address.port}`;
    try {
      const response = await undiciFetch(url, { dispatcher, signal: AbortSignal.timeout(2_000) });
      expect(await response.json()).toEqual({ ok: true });
      const pending = await undiciFetch(`${url}/pending`, {
        dispatcher,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(2_000)]),
      });
      const body = pending.text();
      controller.abort();
      await expect(body).rejects.toMatchObject({ name: 'AbortError' });
    } finally {
      controller.abort();
      await dispatcher.destroy();
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('rejects a bounded malformed compressed WebSocket frame without crashing', () => {
    // Isolate the upstream crash regression from Jest. The fixture talks only to loopback.
    // https://github.com/nodejs/undici/commit/63cf698b611fecc6ee0a17b185b930051e4b982f
    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', `
      import assert from 'node:assert/strict';
      import { once } from 'node:events';
      import { createDeflateRaw, constants } from 'node:zlib';
      import { WebSocketServer } from 'ws';
      import { WebSocket, Agent } from 'undici';
      const limit = 1024 * 1024;
      const server = new WebSocketServer({ host: '127.0.0.1', port: 0, perMessageDeflate: true });
      const agent = new Agent({ webSocket: { maxPayloadSize: limit } });
      let sent = false;
      let received = false;
      let timer;
      await once(server, 'listening');
      server.on('connection', socket => {
        const compressor = createDeflateRaw();
        const chunks = [];
        compressor.on('data', chunk => chunks.push(chunk));
        compressor.write(Buffer.alloc(limit + 64 * 1024));
        compressor.flush(constants.Z_SYNC_FLUSH, () => {
          const payload = Buffer.concat([...chunks, Buffer.from([0, 0, 0, 0, 0, 255, 255])]);
          compressor.destroy();
          const header = Buffer.alloc(10);
          header[0] = 0xc2;
          header[1] = 0x7f;
          header.writeUInt32BE(payload.length, 6);
          sent = true;
          socket._socket.write(Buffer.concat([header, payload]));
        });
      });
      try {
        const client = new WebSocket('ws://127.0.0.1:' + server.address().port, { dispatcher: agent });
        client.addEventListener('message', () => { received = true; });
        await Promise.race([
          once(client, 'close'),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('close timeout')), 3000); }),
        ]);
        assert.equal(sent, true);
        assert.equal(received, false);
        assert.equal(client.readyState, WebSocket.CLOSED);
      } finally {
        clearTimeout(timer);
        for (const socket of server.clients) socket.terminate();
        await agent.destroy();
        await new Promise(resolve => server.close(resolve));
      }
    `], { cwd: repositoryRoot, encoding: 'utf8', timeout: 6_000 });
    expect({ status: result.status, signal: result.signal, stderr: result.stderr, error: result.error?.message })
      .toEqual({ status: 0, signal: null, stderr: '', error: undefined });
  });

  it('contains no temporary npm vulnerability exception registry', () => {
    const policy = readFileSync(auditPolicyScriptPath, 'utf8');

    expect(policy).not.toMatch(/temporaryDirectExceptions/);
    expect(policy).not.toMatch(/temporaryPropagatedExceptions/);
    expect(policy).not.toMatch(/Review no later than 2026-08-10/);
    expect(policy).not.toMatch(/GHSA-/);
    expect(policy).not.toMatch(/candidate package-lock\.json/);
  });

  it.each(['.github/workflows/ci-cd.yml', '.github/workflows/arcanos-release.yml'])(
    'makes the fail-closed repository policy authoritative in %s',
    workflowPath => {
      const workflow = readFileSync(
        path.join(repositoryRoot, workflowPath),
        'utf8',
      );

      expect(workflow).toContain('audit_exit=0');
      expect(workflow).toContain('|| audit_exit=$?');
      expect(workflow).toContain(
        'Production npm audit policy passed (raw npm exit=$audit_exit)',
      );
      expect(workflow).not.toContain('policy_exit=0');
      expect(workflow).not.toContain('|| policy_exit=$?');
      expect(workflow).not.toContain('audit_exit != 0');
      expect(workflow).not.toMatch(/npm audit[^\n]*\|\|\s*true/);
      if (workflowPath === '.github/workflows/ci-cd.yml') {
        expect(workflow).toContain(
          'node scripts/check-npm-audit.js npm-audit.json',
        );
      } else {
        expect(workflow).toContain(
          'node "$AUDIT_POLICY_PATH" npm-audit.json',
        );
      }
    },
  );

  it.each(['.github/workflows/ci-cd.yml', '.github/workflows/arcanos-release.yml'])(
    'pins Python audit tooling and has no vulnerability ignores in %s',
    workflowPath => {
      const workflow = readFileSync(
        path.join(repositoryRoot, workflowPath),
        'utf8',
      );

      expect(workflow).toContain('"pip-audit==2.10.1"');
      expect(workflow).toMatch(
        /python -m pip_audit(?:\s*\\)?\s+--requirement daemon-python\/requirements\.txt/,
      );
      expect(workflow).not.toContain('--ignore-vuln');
    },
  );
});

const { http } = createRequire(import.meta.url)('follow-redirects') as {
  http: {
    request(options: RequestOptions & { sensitiveHeaders?: string[] }, callback: (response: IncomingMessage) => void): ClientRequest;
  };
};
type Echo = { headers: IncomingHttpHeaders; method: string; body: string };

describe('installed follow-redirects credential boundaries (loopback only)', () => {
  const received: IncomingHttpHeaders[] = [];
  const echo = (request: IncomingMessage, response: import('node:http').ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on('data', chunk => chunks.push(Buffer.from(chunk)));
    request.on('end', () => {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ headers: request.headers, method: request.method, body: Buffer.concat(chunks).toString() }));
    });
  };
  const destination = createServer(echo);
  const source = createServer((request, response) => {
    if (request.url === '/echo') { echo(request, response); return; }
    received.push(request.headers);
    request.resume();
    response.writeHead(307, { Location: request.url === '/cross-origin'
      ? `http://127.0.0.1:${destinationPort}/echo` : '/echo' });
    response.end();
  });
  let sourcePort: number;
  let destinationPort: number;

  beforeAll(async () => {
    destination.listen(0, '127.0.0.1');
    await once(destination, 'listening');
    destinationPort = (destination.address() as { port: number }).port;
    source.listen(0, '127.0.0.1');
    await once(source, 'listening');
    sourcePort = (source.address() as { port: number }).port;
  });
  afterAll(async () => {
    await Promise.all([source, destination].map(server => {
      server.closeAllConnections();
      return new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }));
  });

  const send = (options: RequestOptions & { sensitiveHeaders?: string[] }, body = ''): Promise<Echo> => new Promise((resolve, reject) => {
    const request = http.request({ hostname: '127.0.0.1', port: sourcePort, ...options }, response => {
      const chunks: Buffer[] = [];
      response.on('data', chunk => chunks.push(Buffer.from(chunk)));
      response.on('error', reject);
      response.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString()) as Echo); }
        catch (error) { reject(error); }
      });
    });
    request.setTimeout(2_000, () => request.destroy(new Error('Loopback redirect fixture timed out')));
    request.on('error', reject);
    request.end(body);
  });

  it('strips array-form credentials and declared sensitive headers across origins (GHSA-q3jh-wrc6-jgq8)', async () => {
    const result = await send({ path: '/cross-origin', headers: [
      'Host', `127.0.0.1:${sourcePort}`,
      'Authorization', 'test-synthetic-authorization', 'Proxy-Authorization', 'test-synthetic-proxy',
      'Cookie', 'fixture=test-synthetic-cookie', 'X-Private', 'test-synthetic-private', 'X-Public', 'ordinary-value',
    ], sensitiveHeaders: ['X-Private'] });
    expect(received.at(-1)).toMatchObject({ authorization: 'test-synthetic-authorization',
      'proxy-authorization': 'test-synthetic-proxy', cookie: 'fixture=test-synthetic-cookie', 'x-private': 'test-synthetic-private' });
    for (const header of ['authorization', 'proxy-authorization', 'cookie', 'x-private']) expect(result.headers[header]).toBeUndefined();
    expect(result.headers['x-public']).toBe('ordinary-value');
    expect(result.headers.host).toBe(`127.0.0.1:${destinationPort}`);
  });

  it('matches literal regex characters in sensitive names without stripping unrelated headers (GHSA-8r9p-f939-6h3c)', async () => {
    const result = await send({ path: '/cross-origin', headers: {
      Authorization: 'test-synthetic-authorization', 'X-Api^Key': 'test-synthetic-caret', 'X-Token|Secret': 'test-synthetic-pipe',
      'X-Token': 'ordinary-token-name', Secret: 'test-ordinary-secret-name',
    }, sensitiveHeaders: ['X-Api^Key', 'X-Token|Secret'] });
    expect(received.at(-1)).toMatchObject({ 'x-api^key': 'test-synthetic-caret', 'x-token|secret': 'test-synthetic-pipe' });
    for (const header of ['authorization', 'x-api^key', 'x-token|secret']) expect(result.headers[header]).toBeUndefined();
    expect(result.headers['x-token']).toBe('ordinary-token-name');
    expect(result.headers.secret).toBe('test-ordinary-secret-name');
  });

  it.each(['object', 'array'] as const)('strips cross-realm sensitive headers from %s-form headers (GHSA-mrwp-f3q8-3g9p)', async form => {
    const sensitiveHeaders = runInNewContext("['X-Private']") as string[];
    expect(Array.isArray(sensitiveHeaders)).toBe(true);
    expect(sensitiveHeaders instanceof Array).toBe(false);
    const headers = form === 'array' ? [
      'Host', `127.0.0.1:${sourcePort}`,
      'X-Private', 'test-synthetic-cross-realm', 'X-Public', 'ordinary-value',
    ] : {
      'X-Private': 'test-synthetic-cross-realm', 'X-Public': 'ordinary-value',
    };
    const result = await send({ path: '/cross-origin', headers, sensitiveHeaders });

    expect(received.at(-1)).toMatchObject({
      'x-private': 'test-synthetic-cross-realm', 'x-public': 'ordinary-value',
    });
    expect(result.headers['x-private']).toBeUndefined();
    expect(result.headers['x-public']).toBe('ordinary-value');
    expect(result.headers.host).toBe(`127.0.0.1:${destinationPort}`);
  });

  it.each(['/echo', '/same-origin'])('preserves ordinary POST bodies and same-origin credentials through %s', async path => {
    const body = 'ordinary Unicode body: snowman \u2603';
    const result = await send({ path, method: 'POST', headers: {
      Authorization: 'test-synthetic-same-origin', 'Content-Type': 'text/plain', 'Content-Length': Buffer.byteLength(body),
    } }, body);
    expect(result).toMatchObject({ method: 'POST', body, headers: {
      authorization: 'test-synthetic-same-origin', 'content-type': 'text/plain', 'content-length': String(Buffer.byteLength(body)),
    } });
  });
});
