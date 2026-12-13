/* eslint-disable @typescript-eslint/no-explicit-any */
import { serviceDb } from '../serverAuth';
import { recordSocialOnboarding } from '../onboardingProgressWriter';
import {
    ClanServiceError,
    getClan,
    getClanLevelConfig,
    getPlayerClan,
} from './clanCoreService';
import type {
    ClanMember,
    ClanJoinRequest,
    ClanRole,
} from '@3077/protocol/clan/types';

/**
 * Fetch all members of a clan.
 */
export async function getClanMembers(clanId: string): Promise<ClanMember[]> {
    const db = serviceDb();
    const { data, error } = await (db as any)
        .from('clan_members')
        .select(`
            *,
            player:players (
                username,
                avatar_url,
                rank_tier
            )
        `)
        .eq('clan_id', clanId)
        .order('role', { ascending: true })
        .order('war_points', { ascending: false });

    if (error) {
        throw new ClanServiceError(error.message, 500);
    }
    return (data || []) as ClanMember[];
}

/**
 * Fetch pending join requests for a clan (for commander/officers).
 */
export async function getJoinRequests(clanId: string): Promise<ClanJoinRequest[]> {
    const db = serviceDb();
    const { data, error } = await (db as any)
        .from('clan_join_requests')
        .select(`
            *,
            player:players (
                username,
                avatar_url,
                rank_tier
            )
        `)
        .eq('clan_id', clanId)
        .eq('status', 'pending')
        .order('created_at', { ascending: false });

    if (error) throw new ClanServiceError(error.message, 500);
    return (data || []) as ClanJoinRequest[];
}

/**
 * Request to join a clan or join directly if policy is 'open'.
 */
export async function requestJoinClan(clanId: string, walletAddress: string): Promise<{
    status: 'joined' | 'pending';
    message: string;
}> {
    const db = serviceDb();
    const wallet = walletAddress.toLowerCase();

    // Check if already in a clan
    const existing = await getPlayerClan(wallet);
    if (existing) {
        throw new ClanServiceError('You are already a member of a clan', 409);
    }

    const clan = await getClan(clanId);
    if (!clan) throw new ClanServiceError('Clan not found', 404);

    const levelConfig = await getClanLevelConfig(clan.level);
    const memberCap = levelConfig?.member_cap ?? 20;

    if (clan.member_count >= memberCap) {
        throw new ClanServiceError('This clan has reached its member capacity', 400, 'CLAN_FULL');
    }

    if (clan.join_policy === 'invite_only') {
        throw new ClanServiceError('This clan is invite-only', 403, 'INVITE_ONLY');
    }

    // T4-13-L8: Enforce clan min_rxp and min_level requirements before joining or requesting.
    if ((clan.min_rxp ?? 0) > 0 || (clan.min_level ?? 1) > 1) {
        const { data: playerRow } = await (db as any)
            .from('players')
            .select('rxp, lxp')
            .eq('wallet_address', wallet)
            .maybeSingle();
        const playerRxp = Number(playerRow?.rxp ?? 0);
        const playerLevel = Math.max(1, Math.floor(Math.sqrt(Math.max(0, Number(playerRow?.lxp ?? 0)) / 100)) + 1);
        if ((clan.min_rxp ?? 0) > 0 && playerRxp < clan.min_rxp) {
            throw new ClanServiceError(`Minimum ${clan.min_rxp} RXP required to join this clan`, 403, 'MIN_RXP_NOT_MET');
        }
        if ((clan.min_level ?? 1) > 1 && playerLevel < clan.min_level) {
            throw new ClanServiceError(`Minimum Level ${clan.min_level} required to join this clan`, 403, 'MIN_LEVEL_NOT_MET');
        }
    }

    if (clan.join_policy === 'open') {
        // Direct join
        const { error: joinErr } = await (db as any).from('clan_members').insert({
            clan_id: clanId,
            wallet_address: wallet,
            role: 'member',
        });
        if (joinErr) throw new ClanServiceError(joinErr.message, 500);

        await (db as any).rpc('clan_adjust_member_count', { p_clan_id: clanId, p_delta: 1 });

        // Delete any pending requests
        await (db as any)
            .from('clan_join_requests')
            .delete()
            .eq('wallet_address', wallet);

        try {
            await recordSocialOnboarding(db, wallet, 'clan', 1);
        } catch {
            // Best-effort onboarding credit
        }

        return { status: 'joined', message: 'Successfully joined clan' };
    }

    // Policy is 'request'
    const { error: reqErr } = await (db as any).from('clan_join_requests').upsert({
        clan_id: clanId,
        wallet_address: wallet,
        status: 'pending',
        expires_at: new Date(Date.now() + 7 * 86400 * 1000).toISOString(),
    }, { onConflict: 'clan_id, wallet_address' });

    if (reqErr) throw new ClanServiceError(reqErr.message, 500);

    return { status: 'pending', message: 'Join request submitted to clan officers' };
}

/**
 * Review a join request (Commander or Officer only).
 */
export async function reviewJoinRequest(
    clanId: string,
    reviewerWallet: string,
    targetWallet: string,
    decision: 'accept' | 'reject',
): Promise<void> {
    const db = serviceDb();
    const reviewer = reviewerWallet.toLowerCase();
    const target = targetWallet.toLowerCase();

    // Verify reviewer permissions
    const { data: reviewerMember } = await (db as any)
        .from('clan_members')
        .select('role')
        .eq('clan_id', clanId)
        .eq('wallet_address', reviewer)
        .maybeSingle();

    if (!reviewerMember || !['commander', 'officer'].includes(reviewerMember.role)) {
        throw new ClanServiceError('Only commanders and officers can review join requests', 403);
    }

    const clan = await getClan(clanId);
    if (!clan) throw new ClanServiceError('Clan not found', 404);

    if (decision === 'reject') {
        await (db as any)
            .from('clan_join_requests')
            .update({ status: 'rejected' })
            .eq('clan_id', clanId)
            .eq('wallet_address', target);
        return;
    }

    // Decision: accept
    const levelConfig = await getClanLevelConfig(clan.level);
    const memberCap = levelConfig?.member_cap ?? 20;

    if (clan.member_count >= memberCap) {
        throw new ClanServiceError('Clan is at full capacity', 400, 'CLAN_FULL');
    }

    // Check if target is already in another clan
    const targetClan = await getPlayerClan(target);
    if (targetClan) {
        await (db as any)
            .from('clan_join_requests')
            .delete()
            .eq('clan_id', clanId)
            .eq('wallet_address', target);
        throw new ClanServiceError('User is already a member of another clan', 409);
    }

    // T3-C7: Atomically consume a real pending join request BEFORE enrolling target.
    const { data: consumedReq, error: reqConsumeErr } = await (db as any)
        .from('clan_join_requests')
        .update({ status: 'accepted' })
        .eq('clan_id', clanId)
        .eq('wallet_address', target)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle();
    if (reqConsumeErr) throw new ClanServiceError(reqConsumeErr.message, 500);
    if (!consumedReq) {
        throw new ClanServiceError('No pending join request found for this player', 404);
    }

    // Insert into clan_members
    const { error: addErr } = await (db as any).from('clan_members').insert({
        clan_id: clanId,
        wallet_address: target,
        role: 'member',
    });
    if (addErr) throw new ClanServiceError(addErr.message, 500);

    await (db as any).rpc('clan_adjust_member_count', { p_clan_id: clanId, p_delta: 1 });

    try {
        await recordSocialOnboarding(db, target, 'clan', 1);
    } catch {
        // Best-effort onboarding credit
    }
}

/**
 * Cancel a pending join request.
 */
export async function cancelJoinRequest(clanId: string, walletAddress: string): Promise<void> {
    const db = serviceDb();
    const wallet = walletAddress.toLowerCase();

    await (db as any)
        .from('clan_join_requests')
        .delete()
        .eq('clan_id', clanId)
        .eq('wallet_address', wallet)
        .eq('status', 'pending');
}

/**
 * Leave current clan.
 */
export async function leaveClan(clanId: string, walletAddress: string): Promise<void> {
    const db = serviceDb();
    const wallet = walletAddress.toLowerCase();

    const clan = await getClan(clanId);
    if (!clan) throw new ClanServiceError('Clan not found', 404);

    const { data: member } = await (db as any)
        .from('clan_members')
        .select('role')
        .eq('clan_id', clanId)
        .eq('wallet_address', wallet)
        .maybeSingle();

    if (!member) throw new ClanServiceError('You are not a member of this clan', 404);

    if (member.role === 'commander' && clan.member_count > 1) {
        throw new ClanServiceError('Commanders must transfer leadership before leaving', 400);
    }

    await (db as any)
        .from('clan_members')
        .delete()
        .eq('clan_id', clanId)
        .eq('wallet_address', wallet);

    if (clan.member_count <= 1) {
        // Disband if last member
        await (db as any)
            .from('clans')
            .update({ status: 'archived', member_count: 0 })
            .eq('id', clanId);
    } else {
        await (db as any).rpc('clan_adjust_member_count', { p_clan_id: clanId, p_delta: -1 });
    }
}

/**
 * Kick a member from the clan.
 */
export async function kickMember(clanId: string, actorWallet: string, targetWallet: string): Promise<void> {
    const db = serviceDb();
    const actor = actorWallet.toLowerCase();
    const target = targetWallet.toLowerCase();

    if (actor === target) throw new ClanServiceError('Cannot kick yourself', 400);

    const clan = await getClan(clanId);
    if (!clan) throw new ClanServiceError('Clan not found', 404);

    const { data: actorMember } = await (db as any)
        .from('clan_members')
        .select('role')
        .eq('clan_id', clanId)
        .eq('wallet_address', actor)
        .maybeSingle();

    if (!actorMember || !['commander', 'officer'].includes(actorMember.role)) {
        throw new ClanServiceError('Permission denied', 403);
    }

    const { data: targetMember } = await (db as any)
        .from('clan_members')
        .select('role')
        .eq('clan_id', clanId)
        .eq('wallet_address', target)
        .maybeSingle();

    if (!targetMember) throw new ClanServiceError('Target is not a member of this clan', 404);

    if (targetMember.role === 'commander') {
        throw new ClanServiceError('Cannot kick the commander', 403);
    }
    if (actorMember.role === 'officer' && ['officer', 'commander'].includes(targetMember.role)) {
        throw new ClanServiceError('Officers cannot kick fellow officers or commanders', 403);
    }

    await (db as any)
        .from('clan_members')
        .delete()
        .eq('clan_id', clanId)
        .eq('wallet_address', target);

    await (db as any).rpc('clan_adjust_member_count', { p_clan_id: clanId, p_delta: -1 });
}

/**
 * Promote, demote, or transfer leadership of a member.
 */
export async function updateMemberRole(
    clanId: string,
    commanderWallet: string,
    targetWallet: string,
    newRole: ClanRole,
): Promise<void> {
    const db = serviceDb();
    const commander = commanderWallet.toLowerCase();
    const target = targetWallet.toLowerCase();

    const clan = await getClan(clanId);
    if (!clan) throw new ClanServiceError('Clan not found', 404);
    if (clan.leader_wallet.toLowerCase() !== commander) {
        throw new ClanServiceError('Only the commander can change member roles', 403);
    }
    if (target === commander) {
        throw new ClanServiceError('Commander cannot self-demote; transfer leadership to another member first', 400);
    }

    // T3-C7: Verify target is an active member of this clan before role changes or leadership transfer.
    const { data: targetMember } = await (db as any)
        .from('clan_members')
        .select('id, role')
        .eq('clan_id', clanId)
        .eq('wallet_address', target)
        .maybeSingle();
    if (!targetMember) {
        throw new ClanServiceError('Target player is not a member of this clan', 404);
    }

    if (newRole === 'commander') {
        // Transfer leadership to verified member
        const { data: promoted, error: promoteErr } = await (db as any)
            .from('clan_members')
            .update({ role: 'commander' })
            .eq('clan_id', clanId)
            .eq('wallet_address', target)
            .select('id')
            .maybeSingle();
        if (promoteErr || !promoted) {
            throw new ClanServiceError('Failed to promote target member to commander', 500);
        }

        await (db as any)
            .from('clan_members')
            .update({ role: 'officer' })
            .eq('clan_id', clanId)
            .eq('wallet_address', commander);

        await (db as any)
            .from('clans')
            .update({ leader_wallet: target })
            .eq('id', clanId);

        return;
    }

    if (newRole === 'officer') {
        const levelConfig = await getClanLevelConfig(clan.level);
        const maxOfficers = levelConfig?.officer_slots ?? 2;

        const { count } = await (db as any)
            .from('clan_members')
            .select('*', { count: 'exact', head: true })
            .eq('clan_id', clanId)
            .eq('role', 'officer');

        if ((count || 0) >= maxOfficers) {
            throw new ClanServiceError(`Maximum officer slots (${maxOfficers}) reached for level ${clan.level}`, 400);
        }
    }

    await (db as any)
        .from('clan_members')
        .update({ role: newRole })
        .eq('clan_id', clanId)
        .eq('wallet_address', target);
}
