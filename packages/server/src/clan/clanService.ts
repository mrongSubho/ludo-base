/**
 * Re-export facade preserving all legacy imports from `@/lib/clan/clanService`.
 * Domain logic is split across `clanCoreService`, `clanMembershipService`,
 * `clanTreasuryService`, and `clanMissionsService`.
 */
export * from './clanCoreService';
export * from './clanMembershipService';
export * from './clanTreasuryService';
export * from './clanMissionsService';
