import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const failures = []
const checks = []
const add = (name, ok, detail = '') => {
  checks.push({ name, ok, detail })
  if (!ok) failures.push({ name, detail })
}

const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
const html = read('dist/index.html')
const sourceHtml = read('index.html')
const configText = read('wrangler.jsonc')
const config = JSON.parse(configText.replace(/^\s*\/\/.*$/gm, ''))

const refs = [...html.matchAll(/(?:src|href)="(\/[^"?#]+)"/g)].map((m) => m[1])
const assets = refs.filter((ref) => ref.startsWith('/assets/'))
const bundles = assets.filter((ref) => ref.endsWith('.js'))
const bundle = bundles.map((ref) => read(`dist${ref}`)).join('\n')
add('production HTML has at least one hashed JS bundle', assets.some((x) => /\.js$/.test(x)))
add('all production HTML local asset references exist', refs.every((ref) => fs.existsSync(path.join(root, 'dist', ref.replace(/^\//, '')))), refs.join(', '))
add('source and production HTML do not preload unused Cairo font', !sourceHtml.includes('rel="preload"') && !html.includes('rel="preload"'))
add('Cloudflare deploy target is the confirmed production Worker', config.name === 'performance-sportive')
add('Cloudflare serves dist as an SPA static-assets Worker', config.assets?.directory === './dist' && config.assets?.not_found_handling === 'single-page-application' && !Object.hasOwn(config, 'main'))
add('production Worker URL matches its configured name', configText.includes('https://performance-sportive.ayoubmalleh772.workers.dev'))
add('production bundle contains configured Supabase project', bundle.includes('sfgoqejvbyrbboxluult'))
add('production bundle uses the repaired immediate-activation invitation flow', bundle.includes('needsInvitationSession') && !bundle.includes('needsEmailConfirmation') && !bundle.includes('auth.signUp'))
add('production bundle no longer queries retired Supervisor/explicit-access tables', !bundle.includes('supervisor_institution_access') && !bundle.includes('platform_owner_institution_access') && !bundle.includes('Optional institution access tables are unavailable'))
add('production Platform Owner mutation scope uses database-known institution IDs',
  bundle.includes('Array.isArray(e.knownInstitutionIds)?e.knownInstitutionIds') &&
  /Array\.isArray\(user\.knownInstitutionIds\)/.test(read('src/lib/permissions.js')) &&
  /!known\.includes\(target\)/.test(read('src/lib/permissions.js')))

console.log(JSON.stringify({ checks: checks.length, passed: checks.filter((x) => x.ok).length, failed: failures.length, checks, failures }, null, 2))
if (failures.length) process.exitCode = 1
