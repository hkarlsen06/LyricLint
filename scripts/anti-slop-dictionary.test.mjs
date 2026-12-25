import { describe, expect, test } from 'bun:test';
import { parser } from 'typescript-eslint';
import {
	classifyUnsafeDictionary,
	createTypeEnvironment
} from '../tools/oxlint/anti-slop/shared/dictionary-types.ts';

/** Classifies the type of the last alias in `code`. */
function classify(code) {
	const { ast } = parser.parseForESLint(code);
	return classifyUnsafeDictionary(ast.body.at(-1).typeAnnotation, createTypeEnvironment(ast));
}

describe('generic alias arguments', () => {
	const aliases = 'type Pair<K, V> = Record<K, V>; type Swap<K, V> = Pair<V, K>;';

	test('are read in the scope of the caller when swapped', () => {
		expect(classify(`${aliases} type X = Swap<unknown, string>;`)?.unsafeValue).toBe('unknown');
		expect(classify(`${aliases} type X = Swap<string, unknown>;`)).toBeNull();
	});

	test('do not loop when classified without the outer bindings', () => {
		expect(classify('type Pair<K, V> = Record<K, V>; type X<K, V> = Pair<V, K>;')).toBeNull();
	});
});
