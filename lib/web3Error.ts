const SELECTOR_ERROR_MAP: Record<string, string> = {
    '0x5fc483c5': 'onlyowner',
    '0x80fee105': 'onlyoracle',
    '0xde17a3af': 'badparam',
    '0x9e87fac8': 'paused',
    '0xc5723b51': 'notfound',
    '0x80cb55e2': 'notactive',
    '0x195332a5': 'alreadycompleted',
    '0x646cf558': 'alreadyclaimed',
    '0x8c654dd8': 'prerequisitenotmet',
    '0x945e9268': 'insufficientreserves',
    '0xe0290331': 'reservefloor',
    '0x31a496a3': 'used',
    '0x05312688': 'badsig',
    '0x203d82d8': 'expired',
    '0xac66dbee': 'ceiling',
    '0x1309a563': 'ispaused',
    '0xcce12cb6': 'outsidewindow',
    '0xadec34ff': 'missioninactive',
    '0xc64200e9': 'amountoutofrange',
};

function collectErrorText(err: unknown): string {
    const parts: string[] = [];
    const seen = new Set<unknown>();
    let cur: unknown = err;
    for (let depth = 0; depth < 6 && cur && !seen.has(cur); depth++) {
        seen.add(cur);
        if (cur instanceof Error) {
            if (cur.message) parts.push(cur.message);
        } else if (typeof cur === 'string') {
            parts.push(cur);
        }
        if (typeof cur === 'object' && cur !== null) {
            const obj = cur as Record<string, unknown>;
            if (typeof obj.shortMessage === 'string') parts.push(obj.shortMessage);
            if (typeof obj.details === 'string') parts.push(obj.details);
            if (typeof obj.data === 'string') parts.push(obj.data);
            if (Array.isArray(obj.metaMessages)) {
                for (const m of obj.metaMessages) {
                    if (typeof m === 'string') parts.push(m);
                }
            }
            cur = obj.cause;
        } else {
            break;
        }
    }
    return parts.join(' ');
}

function decodeSelectorTokens(text: string): string {
    const matches = text.match(/0x[0-9a-fA-F]{8}/g);
    if (!matches) return '';
    const decoded: string[] = [];
    for (const sel of matches) {
        const name = SELECTOR_ERROR_MAP[sel.toLowerCase()];
        if (name) decoded.push(name);
    }
    return decoded.join(' ');
}

/**
 * Formats and sanitizes raw Web3/EVM errors into human-friendly, concise notifications.
 * Eliminates internal JSON-RPC envelopes, stack traces, docs URLs, and raw ABI hex dumps.
 */
export function formatWeb3Error(err: unknown): string {
    if (!err) return 'Transaction failed. Please try again.';

    const raw = collectErrorText(err) || (err instanceof Error ? err.message : String(err));
    const decodedNames = decodeSelectorTokens(raw);
    const lower = `${raw} ${decodedNames}`.toLowerCase();

    // 1. User rejection / cancellation in wallet
    if (
        lower.includes('user rejected') ||
        lower.includes('user denied') ||
        lower.includes('rejected the request') ||
        lower.includes('action rejected') ||
        lower.includes('declined')
    ) {
        return 'Transaction cancelled in wallet.';
    }

    // 2. Insufficient balance for transaction fee
    if (
        lower.includes('insufficient funds') ||
        lower.includes('exceeds balance') ||
        lower.includes('not enough funds') ||
        lower.includes('gas * price + value')
    ) {
        return 'Insufficient ETH balance on Base for gas fee.';
    }

    // 3. Contract-level revert reasons (MissionSystem.sol, MissionClaim.sol & Ludo contracts)
    if (lower.includes('onlyoracle')) {
        return 'Attestation signature expired or unauthorized. Please refresh queue.';
    }
    if (lower.includes('onlyowner')) {
        return 'Unauthorized: contract owner privileges required.';
    }
    if (lower.includes('alreadycompleted') || lower.includes('matchsynced')) {
        return 'These matches have already been settled on-chain.';
    }
    if (lower.includes('badparam')) {
        return 'Invalid sync parameters or attestation deadline expired.';
    }
    if (/\bispaused\b|\bpaused\b/.test(lower)) {
        return 'Mission system contract is temporarily paused for maintenance.';
    }
    if (lower.includes('insufficientreserves')) {
        return 'Mission reward pool balance is low. Please try again shortly.';
    }
    if (lower.includes('reservefloor')) {
        return 'Mission reserve floor reached. Please try again later.';
    }
    if (/\bnotfound\b/.test(lower)) {
        return 'Mission reward not found or already settled.';
    }
    if (/\bnotactive\b|\bmissioninactive\b/.test(lower)) {
        return 'This mission is not active on-chain.';
    }
    if (lower.includes('prerequisitenotmet')) {
        return 'Complete the prerequisite onboarding steps first.';
    }
    if (lower.includes('alreadyclaimed')) {
        return 'Reward for this period has already been claimed.';
    }
    if (/\bused\b/.test(lower)) {
        return 'This reward voucher has already been redeemed.';
    }
    if (/\bbadsig\b/.test(lower)) {
        return 'Voucher signature invalid or contract address mismatch. Please refresh and retry.';
    }
    if (/\bexpired\b|\boutsidewindow\b/.test(lower)) {
        return 'Reward voucher or claim window expired. Please request a fresh voucher.';
    }
    if (/\bceiling\b|\bamountoutofrange\b/.test(lower)) {
        return 'Reward amount exceeds contract limit.';
    }

    // 4. Gas limit / batch size issues
    if (
        lower.includes('exceeds max transaction gas limit') ||
        lower.includes('gas limit') ||
        lower.includes('out of gas') ||
        lower.includes('gas required exceeds') ||
        lower.includes('intrinsic gas too low')
    ) {
        return 'Batch exceeds network gas limit. Please sync in smaller batches of 10.';
    }

    // 5. Pending / nonce collisions
    if (
        lower.includes('nonce too low') ||
        lower.includes('replacement transaction underpriced') ||
        lower.includes('already known')
    ) {
        return 'Previous transaction still pending in wallet. Please wait a moment.';
    }

    // 6. Network connectivity
    if (
        lower.includes('network error') ||
        lower.includes('failed to fetch') ||
        lower.includes('timeout') ||
        lower.includes('connection refused')
    ) {
        return 'Network connection issue. Please check your connection and retry.';
    }

    // 7. Check for viem's shortMessage property if present
    if (typeof err === 'object' && err !== null && 'shortMessage' in err) {
        const short = String((err as { shortMessage?: unknown }).shortMessage || '').trim();
        if (
            short &&
            !short.includes('Contract Call:') &&
            !short.includes('args:') &&
            short.length <= 140
        ) {
            return short;
        }
    }

    // 8. Extract clean revert reason regex match
    const revertMatch = raw.match(/reverted with the following reason:\s*([^\n\r]+)/i);
    if (revertMatch && revertMatch[1]) {
        const clean = revertMatch[1].trim().split('Contract Call:')[0].trim();
        if (clean.length > 0 && clean.length <= 120 && !clean.includes('0x')) {
            return clean;
        }
    }

    // Safe general fallback
    return 'Transaction failed on Base. Please try again.';
}
