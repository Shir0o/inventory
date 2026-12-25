export const PRIVATE_SETTINGS_FIELDS = ['people', 'taxId', 'address'] as const;

type SettingsRecord = Record<string, any>;

const PRIVATE_FIELD_SET = new Set<string>(PRIVATE_SETTINGS_FIELDS);

/**
 * Split a settings document into the member-readable system config and the
 * admin-only private metadata (people, organization tax details).
 */
export function splitSettings(source: SettingsRecord | null | undefined): {
  system: SettingsRecord;
  private: SettingsRecord;
} {
  const system: SettingsRecord = {};
  const privateSettings: SettingsRecord = {};
  for (const [key, value] of Object.entries(source || {})) {
    if (PRIVATE_FIELD_SET.has(key)) {
      privateSettings[key] = value;
    } else {
      system[key] = value;
    }
  }
  return { system, private: privateSettings };
}

export function hasPrivateSystemSettings(source: SettingsRecord | null | undefined): boolean {
  return Object.keys(splitSettings(source).private).length > 0;
}

/**
 * The settings object the app should see: members only ever receive the public
 * system config; admins also receive the private document, which overrides any
 * legacy values still present in settings/system.
 */
export function settingsForUser(
  systemDoc: SettingsRecord | null | undefined,
  privateDoc: SettingsRecord | null | undefined,
  isAdmin: boolean
): SettingsRecord {
  const { system } = splitSettings(systemDoc);
  if (!isAdmin) return system;
  const { private: privateSettings } = splitSettings(privateDoc);
  return { ...system, ...privateSettings };
}
