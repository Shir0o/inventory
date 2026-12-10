export interface DrawerA11yStateInput {
  isOpen: boolean;
  isDesktop: boolean;
}

export interface DrawerA11yState {
  isHiddenFromA11y: boolean;
  isModalDrawer: boolean;
  ariaExpanded: boolean;
}

/**
 * Accessibility state for the navigation drawer. On desktop the rail is always
 * visible and non-modal; on mobile it is hidden from assistive technology while
 * closed and behaves as a modal dialog while open.
 */
export function getDrawerA11yState({ isOpen, isDesktop }: DrawerA11yStateInput): DrawerA11yState {
  return {
    isHiddenFromA11y: !isDesktop && !isOpen,
    isModalDrawer: !isDesktop && isOpen,
    ariaExpanded: isOpen,
  };
}
