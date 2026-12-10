import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getDrawerA11yState } from './navigationShell';

test('desktop rail is always exposed and never modal', () => {
  assert.deepEqual(getDrawerA11yState({ isOpen: false, isDesktop: true }), {
    isHiddenFromA11y: false,
    isModalDrawer: false,
    ariaExpanded: false,
  });
  assert.deepEqual(getDrawerA11yState({ isOpen: true, isDesktop: true }), {
    isHiddenFromA11y: false,
    isModalDrawer: false,
    ariaExpanded: true,
  });
});

test('closed mobile drawer is hidden from assistive technology and not modal', () => {
  assert.deepEqual(getDrawerA11yState({ isOpen: false, isDesktop: false }), {
    isHiddenFromA11y: true,
    isModalDrawer: false,
    ariaExpanded: false,
  });
});

test('open mobile drawer is exposed as a modal dialog', () => {
  assert.deepEqual(getDrawerA11yState({ isOpen: true, isDesktop: false }), {
    isHiddenFromA11y: false,
    isModalDrawer: true,
    ariaExpanded: true,
  });
});

test('aria-expanded mirrors the open state regardless of breakpoint', () => {
  for (const isDesktop of [true, false]) {
    assert.equal(getDrawerA11yState({ isOpen: true, isDesktop }).ariaExpanded, true);
    assert.equal(getDrawerA11yState({ isOpen: false, isDesktop }).ariaExpanded, false);
  }
});
