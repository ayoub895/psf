import {
  ALL_TEST_KEYS,
  blankSur20Levels
} from '../src/lib/calc.js'
import {
  activateSur20Barme,
  saveSur20Barme
} from '../src/lib/db.js'

/**
 * Administrator-defined, synthetic SUR 20 test data. These values are test
 * fixtures only; they are not official performance expectations.
 */
export function completeSur20Levels(gender) {
  const levels = blankSur20Levels()
  for (const key of ALL_TEST_KEYS) {
    for (let mark = 0; mark <= 20; mark += 1) {
      levels[key][mark] = key === 'hold' && gender === 'female'
        ? 60 - mark * 2
        : (mark + 1) * 2
    }
  }
  return levels
}

export function installSur20(db, actor, institutionId = 'inst-main') {
  const barmes = {}
  for (const gender of ['male', 'female']) {
    const created = saveSur20Barme(db, actor, {
      institutionId,
      gender,
      levels: completeSur20Levels(gender),
      label: `SUR20 ${gender}`
    })
    if (!created.ok) throw new Error(`SUR20 fixture failed: ${created.error}`)
    if (!created.warnings || created.warnings.length) {
      throw new Error(`SUR20 fixture invalid: ${JSON.stringify(created.warnings)}`)
    }
    const activated = activateSur20Barme(db, actor, created.barme.id)
    if (!activated.ok) throw new Error(`SUR20 activation failed: ${activated.error}`)
    barmes[gender] = created.barme
  }
  return barmes
}
