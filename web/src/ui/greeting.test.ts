import { describe, expect, it } from 'vitest'
import { greeting } from './greeting'

const at = (h: number) => new Date(2026, 11, 8, h, 30)

describe('greeting', () => {
  it('follows the time of day', () => {
    expect(greeting(at(7), 'John Doe')).toBe('Good morning, Dr. John Doe')
    expect(greeting(at(13), 'John Doe')).toBe('Good afternoon, Dr. John Doe')
    expect(greeting(at(19), 'John Doe')).toBe('Good evening, Dr. John Doe')
    expect(greeting(at(2), 'John Doe')).toBe('Good evening, Dr. John Doe')
  })
  it('does not double Dr. and works without a name', () => {
    expect(greeting(at(9), 'Dr. John Doe')).toBe('Good morning, Dr. John Doe')
    expect(greeting(at(9), '  ')).toBe('Good morning')
    expect(greeting(at(9), null)).toBe('Good morning')
  })
})
