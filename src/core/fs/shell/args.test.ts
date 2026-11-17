import { describe, expect, it } from 'vitest'
import { parseArgs, parseCount } from './args'

function ok(argv: string[], spec: Parameters<typeof parseArgs>[1]) {
	const parsed = parseArgs(argv, spec)
	if (!parsed.ok) throw new Error(parsed.error)
	return parsed.args
}

function error(argv: string[], spec: Parameters<typeof parseArgs>[1]): string {
	const parsed = parseArgs(argv, spec)
	if (parsed.ok) throw new Error('expected a refusal')
	return parsed.error
}

describe('parseArgs', () => {
	it('reads a switch', () => {
		expect([...ok(['-l', '/tmp'], { switches: 'l' }).switches]).toEqual(['l'])
	})

	it('reads a cluster of switches', () => {
		expect([...ok(['-ln', 'x.md'], { switches: 'ln' }).switches]).toEqual(['l', 'n'])
	})

	it('reads a value given as the next argument or attached', () => {
		const spec = { values: ['n'] }
		expect(ok(['-n', '5', 'x.md'], spec).values.get('n')).toBe('5')
		expect(ok(['-n5', 'x.md'], spec).values.get('n')).toBe('5')
	})

	it('reads a value after a switch in the same word', () => {
		const args = ok(['-in5', 'x.md'], { switches: 'i', values: ['n'] })
		expect([...args.switches]).toEqual(['i'])
		expect(args.values.get('n')).toBe('5')
	})

	it('accepts the classic -3 shorthand when asked for it', () => {
		expect(ok(['-3', 'x.md'], { numericShorthand: true, values: ['n'] }).values.get('n')).toBe('3')
	})

	it('does not read -3 as a number for a command that did not ask', () => {
		expect(error(['-3', 'x.md'], { switches: 'l' })).toBe(`invalid option -- '3'`)
	})

	it('stops at -- and keeps everything after it as operands', () => {
		const args = ok(['-l', '--', '-weird'], { switches: 'l' })
		expect([...args.switches]).toEqual(['l'])
		expect(args.operands).toEqual(['-weird'])
	})

	it('treats a lone - as an operand', () => {
		expect(ok(['-'], { switches: 'l' }).operands).toEqual(['-'])
	})

	it('keeps operands in order and interleaved with options', () => {
		expect(ok(['a.md', '-l', 'b.md'], { switches: 'l' }).operands).toEqual(['a.md', 'b.md'])
	})

	it('names the flag it does not know', () => {
		expect(error(['-x'], { switches: 'l' })).toBe(`invalid option -- 'x'`)
		expect(error(['-lx'], { switches: 'l' })).toBe(`invalid option -- 'x'`)
	})

	it('says which option is missing its value', () => {
		expect(error(['-n'], { values: ['n'] })).toBe('option -n needs a value')
	})
})

describe('parseCount', () => {
	it('reads a whole non-negative count', () => {
		expect(parseCount('0')).toBe(0)
		expect(parseCount('12')).toBe(12)
		expect(parseCount('0042')).toBe(42)
	})

	it('refuses anything Number() would quietly accept', () => {
		expect(parseCount('1e3')).toBeUndefined()
		expect(parseCount('12abc')).toBeUndefined()
		expect(parseCount('-3')).toBeUndefined()
		expect(parseCount('1.5')).toBeUndefined()
		expect(parseCount('')).toBeUndefined()
	})
})
