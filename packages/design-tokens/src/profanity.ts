/**
 * Shared pure-JS profanity & abuse filter (`DirtySvr` equivalent).
 * Safe for both Next.js API routes and Cloudflare Durable Objects (`MatchRoomCore`).
 * Uses whole-word boundary matching so normal gaming terms (`classic`, `pass`, etc.)
 * are never masked.
 */

const BLOCKED_TERMS: readonly string[] = [
    'fuck',
    'fucker',
    'fucking',
    'shit',
    'bullshit',
    'bitch',
    'bitches',
    'asshole',
    'bastard',
    'cunt',
    'dickhead',
    'motherfucker',
    'nigger',
    'nigga',
    'faggot',
    'fag',
    'retard',
    'retarded',
    'kys',
    'whore',
    'slut',
];

const PHRASE_PATTERNS: readonly RegExp[] = [
    /\bseed\s+phrase\b/gi,
    /\bprivate\s+key\b/gi,
    /\brecovery\s+phrase\b/gi,
    /\bkill\s+your\s*self\b/gi,
];

function escapeRegex(term: string): string {
    return term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const WORD_REGEX = new RegExp(`\\b(${BLOCKED_TERMS.map(escapeRegex).join('|')})\\b`, 'gi');

const ZERO_WIDTH_AND_MARKS = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u0300-\u036F]/g;

/** T4-14-L7: NFKC + zero-width strip + common leetspeak folding for abuse checks. */
function normalizeForModeration(input: string): string {
    return input
        .normalize('NFKC')
        .replace(ZERO_WIDTH_AND_MARKS, '')
        .replace(/[@4]/g, 'a')
        .replace(/3/g, 'e')
        .replace(/[1!|]/g, 'i')
        .replace(/0/g, 'o')
        .replace(/[$5]/g, 's')
        .replace(/7/g, 't');
}

export function containsProfanity(input: string): boolean {
    if (!input) return false;
    const candidates = [input, normalizeForModeration(input)];
    for (const text of candidates) {
        WORD_REGEX.lastIndex = 0;
        if (WORD_REGEX.test(text)) return true;
        for (const rx of PHRASE_PATTERNS) {
            rx.lastIndex = 0;
            if (rx.test(text)) return true;
        }
    }
    return false;
}

export function filterProfanity(input: string): string {
    if (!input) return '';
    // Strip invisible spoofing characters first, then mask direct & leetspeak-evaded terms.
    const cleaned = input.normalize('NFKC').replace(ZERO_WIDTH_AND_MARKS, '');
    let out = cleaned.replace(WORD_REGEX, (match) => '*'.repeat(Math.max(3, match.length)));
    for (const rx of PHRASE_PATTERNS) {
        out = out.replace(rx, (match) => '*'.repeat(Math.max(3, match.length)));
    }
    // Second pass: mask individual obfuscated tokens whose leetspeak-folded form matches a blocked term.
    out = out.replace(/\S+/g, (tok) => {
        const folded = normalizeForModeration(tok);
        WORD_REGEX.lastIndex = 0;
        return WORD_REGEX.test(folded) ? '*'.repeat(Math.max(3, tok.length)) : tok;
    });
    return out;
}
