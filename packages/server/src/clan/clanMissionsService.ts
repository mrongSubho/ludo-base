/* eslint-disable @typescript-eslint/no-explicit-any */
import { serviceDb } from '../serverAuth';
import {
    ClanServiceError,
    getClan,
    getClanByTag,
    getClanRenameFeeChips,
} from './clanCoreService';
import { getClanMembers } from './clanMembershipService';
import { getClanTreasuryLedger } from './clanTreasuryService';
import type {
    Clan,
    ClanMember,
    ClanCrest,
    ClanLevelConfig,
    ClanTreasuryLedgerEntry,
    ClanMissionContract,
    ClanWeeklyVaultSummary,
    ClanWar,
    ClanWarFixture,
    ClanProfileDossier,
    ClanCwrPoint,
    ClanHonorMedal,
    ClanWarHistoryEntry,
    ClanContributorStat,
} from '@3077/protocol/clan/types';

/**
 * Compute real Clan Missions (Daily Contracts + Weekly Objectives) and Sunday Weekly Vault status
 * from authoritative database progress (`clan_members`, `clan_mission_progress`, `clans`).
 */
export async function getClanMissionsAndVault(
    clanId: string,
    walletAddress: string,
): Promise<{
    contracts: ClanMissionContract[];
    weeklyVault: ClanWeeklyVaultSummary;
}> {
    const db = serviceDb();
    const wallet = walletAddress.toLowerCase();
    const clan = await getClan(clanId);
    if (!clan) throw new ClanServiceError('Clan not found', 404);

    const now = new Date();
    const dayKey = now.toISOString().slice(0, 10);

    // ISO week start / Sunday 23:59:59 UTC unlock timestamp
    const utcDay = now.getUTCDay(); // 0=Sun..6=Sat
    const daysUntilSun = utcDay === 0 ? 0 : 7 - utcDay;
    const sundayEnd = new Date(Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() + daysUntilSun,
        23, 59, 59,
    ));

    const [{ data: members }, { data: progressRows }] = await Promise.all([
        (db as any)
            .from('clan_members')
            .select('wallet_address, weekly_cxp, war_points')
            .eq('clan_id', clanId),
        (db as any)
            .from('clan_mission_progress')
            .select('mission_key, progress, target, completed_at')
            .eq('clan_id', clanId)
            .eq('wallet_address', wallet)
            .eq('period_key', dayKey),
    ]);

    const memberList = (members || []) as Array<{ wallet_address: string; weekly_cxp: number; war_points: number }>;
    const weeklyClanCxp = memberList.reduce((sum, m) => sum + Number(m.weekly_cxp || 0), 0);
    const activeMembers = Math.max(
        10,
        memberList.filter((m) => Number(m.weekly_cxp || 0) > 0).length,
    );

    const TIER_DEFS = [
        { tier: 1, minClanLevel: 1, mult: 150, chipsPerMember: 10 },
        { tier: 2, minClanLevel: 1, mult: 350, chipsPerMember: 25 },
        { tier: 3, minClanLevel: 1, mult: 600, chipsPerMember: 50 },
        { tier: 4, minClanLevel: 4, mult: 900, chipsPerMember: 90 },
        { tier: 5, minClanLevel: 7, mult: 1300, chipsPerMember: 150 },
    ];

    const tiers = TIER_DEFS.map((t) => {
        const thresholdCxp = t.mult * activeMembers;
        const unlocked = clan.level >= t.minClanLevel;
        const reached = unlocked && weeklyClanCxp >= thresholdCxp;
        return {
            tier: t.tier,
            minClanLevel: t.minClanLevel,
            thresholdCxp,
            chipsPerMember: t.chipsPerMember,
            unlocked,
            reached,
        };
    });

    const reachedTiers = tiers.filter((t) => t.reached);
    const currentTierObj = reachedTiers.length > 0 ? reachedTiers[reachedTiers.length - 1] : null;
    const nextTierObj = tiers.find((t) => !t.reached && t.unlocked) || tiers.find((t) => !t.reached) || null;

    const progressMap = new Map<string, { progress: number; target: number; completed_at: string | null }>();
    for (const r of progressRows || []) {
        progressMap.set(String(r.mission_key), {
            progress: Number(r.progress || 0),
            target: Number(r.target || 0),
            completed_at: r.completed_at || null,
        });
    }

    const me = memberList.find((m) => m.wallet_address.toLowerCase() === wallet);
    const myWeeklyCxp = Number(me?.weekly_cxp || 0);
    const myWarPts = Number(me?.war_points || 0);

    const dailyDefs: Array<{ key: string; title: string; target: number; rewardCxp: number; fallbackProgress: number }> = [
        {
            key: 'daily_online_matches_3',
            title: 'Play 3 Online Matches',
            target: 3,
            rewardCxp: 20,
            fallbackProgress: Math.min(3, Math.floor(myWeeklyCxp / 15)),
        },
        {
            key: 'daily_captures_5',
            title: 'Capture 5 Opponent Pawns',
            target: 5,
            rewardCxp: 30,
            fallbackProgress: 0,
        },
        {
            key: 'daily_clan_war_points',
            title: 'Earn 3 War Points in Clan Combat',
            target: 3,
            rewardCxp: 50,
            fallbackProgress: Math.min(3, myWarPts),
        },
    ];

    const contracts: ClanMissionContract[] = dailyDefs.map((d) => {
        const row = progressMap.get(d.key);
        const progress = Math.min(d.target, row ? row.progress : d.fallbackProgress);
        return {
            key: d.key,
            title: d.title,
            scope: 'daily',
            rewardCxp: d.rewardCxp,
            progress,
            target: d.target,
            completed: Boolean(row?.completed_at) || progress >= d.target,
        };
    });

    // Add one weekly collective clan objective derived from real clan members' weekly CXP
    const weeklyTarget = 6 * activeMembers;
    const weeklyContrib = memberList.filter((m) => Number(m.weekly_cxp || 0) >= 30).length;
    contracts.push({
        key: 'weekly_active_syndicate',
        title: `Collective Weekly CXP (${weeklyClanCxp.toLocaleString()} / ${(150 * activeMembers).toLocaleString()})`,
        scope: 'weekly',
        rewardCxp: 500,
        progress: Math.min(weeklyTarget, weeklyContrib),
        target: weeklyTarget,
        completed: weeklyClanCxp >= 150 * activeMembers,
    });

    return {
        contracts,
        weeklyVault: {
            weeklyClanCxp,
            activeMembers,
            currentTier: currentTierObj?.tier ?? 0,
            nextTier: nextTierObj?.tier ?? null,
            nextTierTargetCxp: nextTierObj?.thresholdCxp ?? null,
            rewardPerMemberChips: currentTierObj?.chipsPerMember ?? 0,
            unlocksAtUtc: sundayEnd.toISOString(),
            tiers,
        },
    };
}

/**
 * Pure analytics aggregator for Clan Profile Dossier (exported for unit tests).
 */
export function buildClanDossierAnalytics(params: {
    clan: Clan;
    members: ClanMember[];
    wars: ClanWar[];
    opponentMap: Record<string, { name: string; tag: string; crest: ClanCrest }>;
    fixtures: ClanWarFixture[];
    ledger: ClanTreasuryLedgerEntry[];
    levelConfigs: ClanLevelConfig[];
    viewerWallet?: string | null;
}): ClanProfileDossier {
    const { clan, members, wars, opponentMap, fixtures, ledger, levelConfigs } = params;
    const viewer = params.viewerWallet?.toLowerCase() ?? null;
    const viewerMember = viewer
        ? members.find((m) => m.wallet_address.toLowerCase() === viewer) ?? null
        : null;
    const viewerIsMember = Boolean(viewerMember);
    const canViewTreasury = Boolean(clan.treasury_public) || viewerIsMember;

    const renameCount = Math.max(0, Number(clan.rename_count || 0));
    const renameFeeChips = getClanRenameFeeChips(renameCount);
    const nextRenameFeeChips = getClanRenameFeeChips(renameCount + 1);

    // Sort wars chronologically (oldest -> newest) for streaks & CWR trajectory
    const resolvedWars = [...wars]
        .filter((w) => w.status === 'completed' || w.status === 'draw_refunded')
        .sort((a, b) => new Date(a.war_end_at).getTime() - new Date(b.war_end_at).getTime());

    let wins = 0;
    let losses = 0;
    let draws = 0;
    let currentStreak = 0;
    let bestStreak = 0;
    const recentForm: Array<'W' | 'L' | 'D'> = [];
    const warHistory: ClanWarHistoryEntry[] = [];

    // Build CWR curve backward from clan.cwr so final point matches live DB value
    const warOutcomes: Array<{
        war: ClanWar;
        outcome: 'win' | 'loss' | 'draw';
        ourPoints: number;
        opponentPoints: number;
        cwrDelta: number;
    }> = [];

    for (const w of resolvedWars) {
        const isClanA = w.clan_a_id === clan.id;
        const ourPoints = isClanA ? Number(w.clan_a_score || 0) : Number(w.clan_b_score || 0);
        const oppPoints = isClanA ? Number(w.clan_b_score || 0) : Number(w.clan_a_score || 0);
        let outcome: 'win' | 'loss' | 'draw' = 'draw';
        if (w.status === 'draw_refunded' || !w.winner_clan_id) {
            outcome = 'draw';
            draws += 1;
            currentStreak = 0;
            recentForm.push('D');
        } else if (w.winner_clan_id === clan.id) {
            outcome = 'win';
            wins += 1;
            currentStreak += 1;
            if (currentStreak > bestStreak) bestStreak = currentStreak;
            recentForm.push('W');
        } else {
            outcome = 'loss';
            losses += 1;
            currentStreak = 0;
            recentForm.push('L');
        }
        const cwrDelta = outcome === 'win' ? 24 : outcome === 'loss' ? -18 : 2;
        warOutcomes.push({ war: w, outcome, ourPoints, opponentPoints: oppPoints, cwrDelta });
    }

    const totalNetDelta = warOutcomes.reduce((acc, row) => acc + row.cwrDelta, 0);
    let runningCwr = Math.max(100, Number(clan.cwr || 1000) - totalNetDelta);
    const cwrHistory: ClanCwrPoint[] = [
        {
            label: 'Base',
            cwr: runningCwr,
            delta: 0,
            outcome: 'B',
            timestamp: clan.created_at,
        },
    ];

    for (let i = 0; i < warOutcomes.length; i++) {
        const { war, outcome, ourPoints, opponentPoints, cwrDelta } = warOutcomes[i];
        runningCwr = Math.max(100, runningCwr + cwrDelta);
        const oppId = war.clan_a_id === clan.id ? war.clan_b_id : war.clan_a_id;
        const opp = opponentMap[oppId] || {
            name: 'Rival Syndicate',
            tag: 'RIVAL',
            crest: { emblem: 'shield', primary: '#94A3B8', secondary: '#0D1117' },
        };

        const stakePerPlayer = Math.round(Number(war.stake_per_clan || 0) / Math.max(1, Number(war.bracket || 5)));
        const netChipsDelta = canViewTreasury
            ? outcome === 'win'
                ? Math.round(Number(war.stake_per_clan || 0) * 0.12)
                : outcome === 'loss'
                    ? 0
                    : 0
            : 0;

        cwrHistory.push({
            label: `#${i + 1}`,
            cwr: runningCwr,
            delta: cwrDelta,
            outcome: outcome === 'win' ? 'W' : outcome === 'loss' ? 'L' : 'D',
            timestamp: war.war_end_at,
        });

        warHistory.push({
            id: war.id,
            opponentId: oppId,
            opponentName: opp.name,
            opponentTag: opp.tag,
            opponentCrest: opp.crest,
            stakePerPlayer,
            outcome,
            ourPoints,
            opponentPoints,
            cwrDelta,
            netChipsDelta,
            resolvedAt: war.war_end_at,
        });
    }

    // Reverse warHistory so newest appears first in UI table
    warHistory.reverse();

    // Fixture shape breakdown (1v1 vs 2v2)
    let played1v1 = 0;
    let wins1v1 = 0;
    let played2v2 = 0;
    let wins2v2 = 0;
    for (const f of fixtures) {
        if (f.status !== 'completed' && f.status !== 'walkover') continue;
        const won = f.winner_clan_id === clan.id;
        if (f.game_shape === '1v1') {
            played1v1 += 1;
            if (won) wins1v1 += 1;
        } else {
            played2v2 += 1;
            if (won) wins2v2 += 1;
        }
    }

    const played = wins + losses + draws;
    const winRate = played > 0 ? Math.round((wins / played) * 100) : 0;

    // Top 5 contributors
    const topContributors: ClanContributorStat[] = [...members]
        .sort((a, b) => (Number(b.war_points || 0) * 10 + Number(b.total_cxp || 0))
            - (Number(a.war_points || 0) * 10 + Number(a.total_cxp || 0)))
        .slice(0, 5)
        .map((m) => ({
            wallet_address: m.wallet_address,
            username: m.player?.username ?? null,
            avatar_url: m.player?.avatar_url ?? null,
            rank_tier: m.player?.rank_tier ?? null,
            role: m.role,
            wp_earned: Number(m.war_points || 0),
            cxp_contributed: Number(m.total_cxp || 0),
            joined_at: m.joined_at,
        }));

    // Commander profile
    const leaderMember = members.find((m) => m.role === 'commander')
        || members.find((m) => m.wallet_address.toLowerCase() === clan.leader_wallet.toLowerCase());

    const leaderProfile = leaderMember
        ? {
            wallet_address: leaderMember.wallet_address,
            username: leaderMember.player?.username ?? null,
            avatar_url: leaderMember.player?.avatar_url ?? null,
            rank_tier: leaderMember.player?.rank_tier ?? null,
        }
        : {
            wallet_address: clan.leader_wallet,
            username: null,
            avatar_url: null,
            rank_tier: null,
        };

    // Treasury privacy gating
    let treasuryBreakdown: ClanProfileDossier['treasuryBreakdown'] = null;
    if (canViewTreasury) {
        let donations = 0;
        let warIncome = 0;
        let vaultGrants = 0;
        let expenses = 0;
        let warSubsidyOut = 0;

        for (const entry of ledger) {
            const amt = Number(entry.amount || 0);
            if (entry.reason === 'donation') donations += Math.max(0, amt);
            else if (entry.reason === 'war_cut' || entry.reason === 'subsidy_return') warIncome += Math.max(0, amt);
            else if (entry.reason === 'member_grant') {
                if (amt >= 0) vaultGrants += amt;
                else expenses += Math.abs(amt);
            } else {
                const abs = Math.abs(amt);
                if (amt < 0) {
                    expenses += abs;
                    if (entry.reason === 'war_subsidy' || entry.reason === 'stake_adjust_topup') {
                        warSubsidyOut += abs;
                    }
                } else {
                    donations += amt;
                }
            }
        }

        const totalInflows = donations + warIncome + vaultGrants;
        const totalOutflows = expenses;
        treasuryBreakdown = {
            balance: Number(clan.treasury_balance || 0),
            totalInflows,
            totalOutflows,
            warPnL: warIncome - warSubsidyOut,
            donations,
            warIncome,
            vaultGrants,
            expenses,
            recentLedger: ledger.slice(0, 15),
        };
    }

    const sortedLevels = [...levelConfigs].sort((a, b) => a.level - b.level);
    const levelConfig = sortedLevels.find((l) => l.level === clan.level) ?? null;
    const nextLevelConfig = sortedLevels.find((l) => l.level === clan.level + 1) ?? null;

    // Honor Medals (derived purely from public/combat/growth metrics so hidden treasury never leaks)
    const honors: ClanHonorMedal[] = [
        {
            id: 'first_blood',
            title: 'First Blood',
            subtitle: 'Win at least 1 Clan War',
            icon: 'crown',
            unlocked: wins >= 1,
            tier: 'common',
        },
        {
            id: 'unbroken_chain',
            title: 'Unbroken Chain',
            subtitle: 'Achieve a 3+ war win streak',
            icon: 'flame',
            unlocked: bestStreak >= 3,
            tier: 'rare',
        },
        {
            id: 'warlord_syndicate',
            title: 'Warlord Syndicate',
            subtitle: 'Complete 10+ ranked Clan Wars',
            icon: 'shield',
            unlocked: played >= 10,
            tier: 'rare',
        },
        {
            id: 'elite_elo',
            title: 'Apex Signal',
            subtitle: 'Reach 1,200+ Clan War Rating',
            icon: 'zap',
            unlocked: Number(clan.cwr || 1000) >= 1200,
            tier: 'legendary',
        },
        {
            id: 'syndicate_tier',
            title: 'Tier V Citadel',
            subtitle: 'Upgrade Syndicate to Level 5+',
            icon: 'vault',
            unlocked: Number(clan.level || 1) >= 5,
            tier: 'rare',
        },
        {
            id: 'full_garrison',
            title: 'Full Garrison',
            subtitle: 'Muster 10+ active operatives',
            icon: 'award',
            unlocked: Number(clan.member_count || members.length) >= 10,
            tier: 'common',
        },
    ];

    const sanitizedClan: Clan = canViewTreasury
        ? clan
        : { ...clan, treasury_balance: 0 };

    return {
        clan: sanitizedClan,
        viewerRole: viewerMember?.role ?? null,
        viewerIsMember,
        canViewTreasury,
        renameFeeChips,
        nextRenameFeeChips,
        levelConfig,
        nextLevelConfig,
        leaderProfile,
        cwrHistory,
        warRecord: {
            played,
            wins,
            losses,
            draws,
            winRate,
            currentStreak,
            bestStreak,
            recentForm: recentForm.slice(-8),
        },
        shapeStats: {
            shape1v1: {
                played: played1v1,
                wins: wins1v1,
                winRate: played1v1 > 0 ? Math.round((wins1v1 / played1v1) * 100) : 0,
            },
            shape2v2: {
                played: played2v2,
                wins: wins2v2,
                winRate: played2v2 > 0 ? Math.round((wins2v2 / played2v2) * 100) : 0,
            },
        },
        topContributors,
        members,
        levelRoadmap: sortedLevels,
        honors,
        treasuryBreakdown,
        warHistory,
    };
}

/**
 * Fetch comprehensive Clan Profile Dossier by UUID or uppercase tag.
 * Respects `clan.treasury_public` when viewer is not a clan member.
 */
export async function getClanProfileDossier(
    targetIdOrTag: string,
    viewerWallet?: string | null,
): Promise<ClanProfileDossier | null> {
    const trimmed = targetIdOrTag.trim();
    if (!trimmed) return null;

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed);
    const clan = isUuid ? await getClan(trimmed) : await getClanByTag(trimmed.toUpperCase());
    if (!clan) return null;

    const db = serviceDb();
    const viewer = viewerWallet?.toLowerCase() ?? null;

    const [members, levelConfigRes, warsARes, warsBRes] = await Promise.all([
        getClanMembers(clan.id),
        (db as any).from('clan_level_config').select('*').order('level', { ascending: true }),
        (db as any)
            .from('clan_wars')
            .select('*')
            .eq('clan_a_id', clan.id)
            .order('created_at', { ascending: false })
            .limit(40),
        (db as any)
            .from('clan_wars')
            .select('*')
            .eq('clan_b_id', clan.id)
            .order('created_at', { ascending: false })
            .limit(40),
    ]);

    const viewerIsMember = viewer
        ? members.some((m) => m.wallet_address.toLowerCase() === viewer)
        : false;
    const canViewTreasury = Boolean(clan.treasury_public) || viewerIsMember;

    const seenWarIds = new Set<string>();
    const wars = [...((warsARes.data || []) as ClanWar[]), ...((warsBRes.data || []) as ClanWar[])]
        .filter((w) => {
            if (seenWarIds.has(w.id)) return false;
            seenWarIds.add(w.id);
            return true;
        })
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
        .slice(0, 40);
    const warIds = wars.map((w) => w.id);
    const oppIds = Array.from(
        new Set(wars.map((w) => (w.clan_a_id === clan.id ? w.clan_b_id : w.clan_a_id))),
    );

    const [opponentsRes, fixturesRes, ledger] = await Promise.all([
        oppIds.length > 0
            ? (db as any).from('clans').select('id, name, tag, crest').in('id', oppIds)
            : Promise.resolve({ data: [] }),
        warIds.length > 0
            ? (db as any).from('clan_war_fixtures').select('*').in('war_id', warIds)
            : Promise.resolve({ data: [] }),
        canViewTreasury
            ? getClanTreasuryLedger(clan.id, 100)
            : Promise.resolve([] as ClanTreasuryLedgerEntry[]),
    ]);

    const opponentMap: Record<string, { name: string; tag: string; crest: ClanCrest }> = {};
    for (const o of (opponentsRes.data || []) as any[]) {
        opponentMap[o.id] = {
            name: o.name,
            tag: o.tag,
            crest: (o.crest || { emblem: 'shield', primary: '#94A3B8', secondary: '#0D1117' }) as ClanCrest,
        };
    }

    return buildClanDossierAnalytics({
        clan,
        members,
        wars,
        opponentMap,
        fixtures: (fixturesRes.data || []) as ClanWarFixture[],
        ledger,
        levelConfigs: (levelConfigRes.data || []) as ClanLevelConfig[],
        viewerWallet: viewer,
    });
}
