const test = require('node:test')
const assert = require('node:assert')
const { add, subtract, multiply, divide } = require('../src/calc')

test('add', () => assert.strictEqual(add(2, 3), 5))
test('subtract', () => assert.strictEqual(subtract(5, 3), 2))
test('multiply', () => assert.strictEqual(multiply(4, 3), 12))
test('divide', () => assert.strictEqual(divide(8, 2), 4))
test('divide by zero throws', () => assert.throws(() => divide(1, 0), /Division by zero/))
