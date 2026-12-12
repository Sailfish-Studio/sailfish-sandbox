import {describe, expect, test} from 'vitest';
import * as ScratchUtils from '../src/lib/ScratchUtils.ts';

describe('ScratchUtils', () => {
  test('isValidUsername', () => {
    expect(ScratchUtils.isValidUsername('griffpatch')).toBe(true);
    expect(ScratchUtils.isValidUsername('30charcterusernamesarethelimit')).toBe(true);
    expect(ScratchUtils.isValidUsername('30charcterusernamesarethelimit1')).toBe(false);
    expect(ScratchUtils.isValidUsername('')).toBe(false);
    expect(ScratchUtils.isValidUsername(' ')).toBe(false);
    expect(ScratchUtils.isValidUsername('a')).toBe(false);
    expect(ScratchUtils.isValidUsername('ab')).toBe(false);
    expect(ScratchUtils.isValidUsername('abc')).toBe(true);
    expect(ScratchUtils.isValidUsername('0123908345_-sdklfjlskjKLSDJF')).toBe(true);
    expect(ScratchUtils.isValidUsername('sdflsj*')).toBe(false);
    expect(ScratchUtils.isValidUsername('sdflsj(+ ')).toBe(false);
  });

  test('isValidIdentifier', () => {
    expect(ScratchUtils.isValidIdentifier('0')).toBe(true);
    expect(ScratchUtils.isValidIdentifier('1')).toBe(true);
    expect(ScratchUtils.isValidIdentifier('100000')).toBe(true);
    expect(ScratchUtils.isValidIdentifier('999999999999999')).toBe(true);
    expect(ScratchUtils.isValidIdentifier('3489934')).toBe(true);
    expect(ScratchUtils.isValidIdentifier('-1')).toBe(false);
    expect(ScratchUtils.isValidIdentifier('e')).toBe(false);
    expect(ScratchUtils.isValidIdentifier('7.3')).toBe(false);
    expect(ScratchUtils.isValidIdentifier(' ')).toBe(false);
    expect(ScratchUtils.isValidIdentifier('')).toBe(false);
  });

  test('isValidOffset', () => {
    expect(ScratchUtils.isValidOffset('0')).toBe(true);
    expect(ScratchUtils.isValidOffset('1')).toBe(true);
    expect(ScratchUtils.isValidOffset('1.1')).toBe(false);
    expect(ScratchUtils.isValidOffset('20')).toBe(true);
    expect(ScratchUtils.isValidOffset('200')).toBe(true);
    expect(ScratchUtils.isValidOffset('2000')).toBe(true);
    expect(ScratchUtils.isValidOffset('20.0')).toBe(false);
    expect(ScratchUtils.isValidOffset('-5')).toBe(false);
    expect(ScratchUtils.isValidOffset('')).toBe(false);
    expect(ScratchUtils.isValidOffset('egroij')).toBe(false);
  });

  test('isValidAssetMd5ext', () => {
    expect(ScratchUtils.isValidAssetMd5ext(`${'a'.repeat(32)}.png`)).toBe(true);
    expect(ScratchUtils.isValidAssetMd5ext(`${'a'.repeat(31)}.png`)).toBe(false);
    expect(ScratchUtils.isValidAssetMd5ext(`${'A'.repeat(32)}.png`)).toBe(false);
    expect(ScratchUtils.isValidAssetMd5ext('invalid.png')).toBe(false);
    expect(ScratchUtils.isValidAssetMd5ext(`${'a'.repeat(32)}`)).toBe(false);
  });
});
