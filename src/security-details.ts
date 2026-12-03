import type { Localization } from './locale.js';

export type SecurityFields = {
  securityCode: number | string | null;
  faction: string[];
  intensity: string | null;
  period?: 'day' | 'night';
  utilityCode?: number | string | null;
};

export function securityDetails(fields: SecurityFields, { formatNumber, messages }: Localization) {
  const { securityCode, faction, intensity, period, utilityCode } = fields;
  const securityLabel = period
    ? `${messages.districtSecurity} (${period === 'day' ? messages.securityDay : messages.securityNight})`
    : messages.districtSecurity;
  const rows = [
    [securityLabel, typeof securityCode === 'number' ? formatNumber(securityCode) : securityCode],
    [messages.districtFaction, faction.join(' · ')],
    [messages.districtIntensity, intensity],
  ];
  if (utilityCode !== undefined) {
    rows.push([messages.districtUtility, typeof utilityCode === 'number' ? formatNumber(utilityCode) : utilityCode]);
  }

  const stats = document.createElement('dl');
  stats.className = 'district-codes';
  for (const [label, value] of rows) {
    const term = document.createElement('dt');
    const definition = document.createElement('dd');
    term.textContent = label;
    definition.textContent = value || messages.districtUnknown;
    stats.append(term, definition);
  }
  return stats;
}
