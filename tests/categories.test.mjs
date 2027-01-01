import test from 'node:test'
import assert from 'node:assert/strict'
import { canonicalCategory, PRODUCT_CATALOG } from '../src/lib/pricing.ts'

test('older wheat/flour and oil/ghee category values read as the current names', () => {
  for (const v of ['WHEAT', 'Wheat', 'wheat', ' flour ', 'FLOUR', 'Atta', 'wheat & flour', 'Wheat and Flour', 'Wheat & Flour']) assert.equal(canonicalCategory(v), 'Wheat & Flour')
  for (const v of ['OIL', 'Oil', 'oil', 'Oils', 'GHEE', ' ghee', 'oil & ghee', 'OIL AND GHEE', 'Oil & Ghee']) assert.equal(canonicalCategory(v), 'Oil & Ghee')
})

test('every other category, including the hidden marker, is left exactly as saved', () => {
  for (const v of ['RICE', 'PULSES', 'SPICES', 'SEEDS', 'DRY FRUITS', 'EXTRA ITEMS', '__HIDDEN__', 'Oil Seeds', 'Wheatgrass', '']) assert.equal(canonicalCategory(v), v)
})

test('the built-in list keeps all its products, 9 of them under Wheat & Flour', () => {
  assert.equal(PRODUCT_CATALOG.length, 88)
  assert.equal(PRODUCT_CATALOG.filter(p => p.category === 'Wheat & Flour').length, 9)
  assert.equal(PRODUCT_CATALOG.some(p => p.category === 'WHEAT'), false)
})
