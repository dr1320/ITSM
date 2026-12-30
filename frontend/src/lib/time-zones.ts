/** Browsers still report some zones by names that were replaced; people look for the current ones. */
const RENAMED: Record<string, string> = {
  'America/Buenos_Aires': 'America/Argentina/Buenos_Aires',
  'America/Godthab': 'America/Nuuk',
  'America/Indianapolis': 'America/Indiana/Indianapolis',
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Europe/Kiev': 'Europe/Kyiv',
};
const modern = (zone: string) => RENAMED[zone] ?? zone;
const all: string[] = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone').map(modern).sort() : [];

/** Every zone the browser knows, always including the one in use. */
export const zones = (current: string): string[] => Array.from(new Set([current, 'UTC', ...all]));
export const localZone = (): string => modern(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
