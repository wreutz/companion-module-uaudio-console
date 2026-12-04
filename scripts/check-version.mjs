#!/usr/bin/env node
// Checks that package.json and companion/manifest.json carry the same version and, when a tag is
// given, that the tag matches it too ("v0.8.0" or "0.8.0").
//   node scripts/check-version.mjs            versions in sync?
//   node scripts/check-version.mjs v0.8.0     ... and the tag matches?
// Used by the GitHub workflows; writes version=<x> to $GITHUB_OUTPUT when running there.
import { readFileSync, appendFileSync } from 'node:fs'

const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'))
const pkg = read('package.json').version
const manifest = read('companion/manifest.json').version
const tagArg = process.argv[2]
const tag = tagArg ? tagArg.replace(/^refs\/tags\//, '').replace(/^v/, '') : null

const problems = []
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(pkg)) problems.push(`package.json version "${pkg}" is not semver`)
if (pkg !== manifest) problems.push(`package.json is ${pkg} but companion/manifest.json is ${manifest}`)
if (tag !== null && tag !== pkg) problems.push(`tag ${tagArg} does not match version ${pkg}`)

if (problems.length) {
	for (const p of problems) console.error(`✗ ${p}`)
	console.error('Set the same version in package.json and companion/manifest.json, then tag v<version>.')
	process.exit(1)
}
console.log(`✓ version ${pkg}${tag !== null ? ` matches tag ${tagArg}` : ''}`)
if (process.env.GITHUB_OUTPUT) {
	appendFileSync(process.env.GITHUB_OUTPUT, `version=${pkg}\nprerelease=${pkg.includes('-')}\n`)
}
